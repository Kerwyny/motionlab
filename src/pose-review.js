// Review a small number of 2D observations without claiming to recover new depth.
// MediaPipe landmark order; left and right refer to the subject, not the image.
import { capture } from './suggest.js'
export const BODY_IDS = [11,12,13,14,15,16,23,24,25,26,27,28]
const names = ['左肩','右肩','左肘','右肘','左腕','右腕','左髋','右髋','左膝','右膝','左踝','右踝']
const edges = [[0,1],[0,2],[2,4],[1,3],[3,5],[0,6],[1,7],[6,7],[6,8],[8,10],[7,9],[9,11]]
const unit = n => Number.isFinite(n) && n >= 0 && n <= 1
const point = p => Array.isArray(p) && p.length === 2 && p.every(unit)
const clamp = n => Math.max(0, Math.min(1,n))
const finite = p => Number.isFinite(p?.x) && Number.isFinite(p?.y)
const ease = x => x*x*(3-2*x)
const confidence = p => Number.isFinite(p?.visibility) ? p.visibility : 0
const coordinate = p => finite(p) && unit(p.x) && unit(p.y) ? [p.x,p.y] : null
const dependents = {15:[17,19,21],16:[18,20,22],27:[29,31],28:[30,32]}

export function reviewCandidates(frames, time, limit = 6) {
  if (!frames.length) return []
  limit = Math.min(frames.length, Math.max(1, Math.min(6,Math.floor(limit))))
  const nearest = t => frames.reduce((best,f,i) => Math.abs(f.t-t)<Math.abs(frames[best].t-t) ? i : best, 0)
  const indices = [nearest(time)]
  for (let k=0;k<limit;k++) {
    const i=nearest(frames[0].t+(frames.at(-1).t-frames[0].t)*k/Math.max(1,limit-1))
    if (!indices.includes(i)) indices.push(i)
  }
  // Fill holes caused by missing samples without duplicating any image.
  while(indices.length<limit){
    let best=-1, distance=-1
    for(let i=0;i<frames.length;i++) if(!indices.includes(i)){
      const d=Math.min(...indices.map(j=>Math.abs(frames[j].t-frames[i].t)))
      if(d>distance){distance=d;best=i}
    }
    if(best<0)break
    indices.push(best)
  }
  return indices.slice(0,limit).map(index=>({index,t:frames[index].t,points:BODY_IDS.map(j=>coordinate(frames[index].lm?.[j]))}))
}

export function bodySuggestions(response, selected) {
  if (!Array.isArray(response?.frames)) return []
  return selected.flatMap(f=>{
    const matches=response.frames.filter(x=>x?.id===f.id)
    const p=matches.length===1 ? matches[0].points : null
    if (!Array.isArray(p)||p.length!==BODY_IDS.length||!p.every(q=>q===null||point(q))) return []
    return [{...f, proposal:p.map(q=>q?.slice()??null)}]
  })
}

// Fit a single approximate orthographic scale from well-observed links.
// A perspective image cannot uniquely determine depth. Reject ill-conditioned
// or contradictory fits rather than treating the vision model as a 3D sensor.
export function projectionScale(frames, aspect) {
  if (!(Number.isFinite(aspect)&&aspect>0)) return null
  const ratios=[]
  for(let i=0;i<frames.length;i+=Math.max(1,Math.floor(frames.length/60))){
    const {lm,w}=frames[i]
    for(const [a,b] of edges){
      const j=BODY_IDS[a],k=BODY_IDS[b],p=lm?.[j],q=lm?.[k],r=w?.[j],s=w?.[k]
      if(![p,q,r,s].every(v=>finite(v)&&confidence(v)>=0.45)) continue
      const x=(q.x-p.x)*aspect,y=q.y-p.y,u=s.x-r.x,v=s.y-r.y
      const d=Math.hypot(x,y),e=Math.hypot(u,v)
      if(d<0.035||e<0.035) continue
      const dot=x*u+y*v
      if(dot/(d*e)<0.85)continue
      const scale=dot/(d*d)
      if(scale>=0.2&&scale<=20)ratios.push(scale)
    }
  }
  if(ratios.length<4)return null
  ratios.sort((a,b)=>a-b)
  const m=ratios[Math.floor(ratios.length/2)]
  return ratios[Math.floor(ratios.length*0.75)]/ratios[Math.floor(ratios.length*0.25)]<=1.8 ? m : null
}

export function applyPoseCorrections(frames, edits, aspect) {
  if (!frames.length) return {frames,count:0,scale:null}
  const group=[0]
  for(let i=1;i<frames.length;i++){
    const a=frames[i-1],b=frames[i]
    const jump=[11,12,23,24].filter(j=>finite(a.lm?.[j])&&finite(b.lm?.[j])&&Math.hypot(a.lm[j].x-b.lm[j].x,a.lm[j].y-b.lm[j].y)>0.19).length
    group.push(group[i-1]+Number(b.t-a.t>0.22||jump>=3))
  }
  const anchors=BODY_IDS.map(()=>new Map()), seen=new Set()
  let count=0
  for(const e of edits){
    if(!Number.isInteger(e.index)||!frames[e.index]||seen.has(e.index)||!Array.isArray(e.points)||e.points.length!==BODY_IDS.length) continue
    seen.add(e.index)
    const f=frames[e.index]
    BODY_IDS.forEach((id,j)=>{
      const p=e.points[j],old=coordinate(f.lm?.[id])
      if(!point(p)||!old)return
      const dx=p[0]-old[0],dy=p[1]-old[1]
      if(Math.hypot(dx,dy)>0.0001)count++
      const g=group[e.index]
      if(!anchors[j].has(g))anchors[j].set(g,[])
      anchors[j].get(g).push({t:f.t,dx,dy})
    })
  }
  const scale=projectionScale(frames,aspect)
  if(!count)return {frames,count,scale}
  for(const map of anchors)for(const rows of map.values())rows.sort((a,b)=>a.t-b.t)
  const radius=0.35
  function displacement(rows,t){
    if(!rows?.length)return [0,0]
    const i=rows.findIndex(a=>a.t>=t)
    const a=i===0?null:rows[i<0?rows.length-1:i-1], b=i<0?null:rows[i]
    if(b&&Math.abs(b.t-t)<1e-7)return [b.dx,b.dy]
    if(a&&b&&b.t-a.t<=2*radius){
      const s=ease((t-a.t)/(b.t-a.t))
      return [a.dx+(b.dx-a.dx)*s,a.dy+(b.dy-a.dy)*s]
    }
    const k=!a?b:!b?a:t-a.t<b.t-t?a:b
    const s=ease(Math.max(0,1-Math.abs(t-k.t)/radius))
    return [s*k.dx,s*k.dy]
  }
  const corrected=frames.map((f,i)=>{
    const shifts=new Map()
    BODY_IDS.forEach((id,j)=>{
      const p=coordinate(f.lm?.[id])
      if(!p)return
      const [dx,dy]=displacement(anchors[j].get(group[i]),f.t)
      if(Math.hypot(dx,dy)<1e-8)return
      const q=[clamp(p[0]+dx)-p[0],clamp(p[1]+dy)-p[1]]
      shifts.set(id,q)
      for(const k of dependents[id]||[])shifts.set(k,q)
    })
    if(!shifts.size)return f
    const lm=f.lm.map((p,j)=>{
      const d=shifts.get(j)
      if(!d||!coordinate(p))return p
      return {...p,x:clamp(p.x+d[0]),y:clamp(p.y+d[1])}
    })
    const w=scale ? f.w.map((p,j)=>{
      const d=shifts.get(j)
      return d&&finite(p) ? {...p,x:p.x+d[0]*aspect*scale,y:p.y+d[1]*scale} : p
    }):f.w
    return {...f,lm,w}
  })
  return {frames:corrected,count,scale}
}

export async function reviewBodyPose({video,exercise,frames,position,commit}){
  const modal=document.getElementById('gptDialog')
  if(modal.open)return
  const ctl=new AbortController(),signal=ctl.signal
  modal.innerHTML='<div class="between"><h2>全身关节点复核</h2><button class="small" id="gClose">关闭</button></div><p id="gIntro">正在本机提取关键帧…</p><div id="gGrid"></div><p role="status" id="gStatus"></p><div class="row wrap" id="gMethods" hidden><button id="gSend" class="primary small" disabled>发送所选画面给 GPT</button><button id="gManual" class="small">仅手动修正</button></div><div class="row wrap" id="gReview" hidden><button id="gBack" class="small">重新选择</button><button id="gAccept" class="primary small">应用所选建议</button></div>'
  const $=id=>modal.querySelector('#'+id)
  let captures=[],selected=[],enabled=false,pending=false
  const status=s=>{$('gStatus').textContent=s}
  modal.onclose=()=>{ctl.abort();modal.replaceChildren()}
  $('gClose').onclick=()=>modal.close()
  modal.showModal()
  function paint(canvas,f,proposal){
    const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height
    ctx.drawImage(f.canvas,0,0,w,h)
    for(const [pts,color] of [[f.points,'#65ece1'],[proposal,'#d0a0ff']]){
      if(!pts)continue
      ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=Math.max(2,Math.min(w,h)/150)
      for(const [a,b] of edges)if(pts[a]&&pts[b]){
        ctx.beginPath();ctx.moveTo(pts[a][0]*w,pts[a][1]*h);ctx.lineTo(pts[b][0]*w,pts[b][1]*h);ctx.stroke()
      }
      for(let i=0;i<pts.length;i++)if(pts[i]){
        const [x,y]=pts[i];ctx.beginPath();ctx.arc(x*w,y*h,ctx.lineWidth*1.8,0,Math.PI*2);ctx.fill()
        if(proposal===pts){ctx.font='bold '+Math.max(12,Math.min(w,h)/32)+'px sans-serif';ctx.fillText(names[i],x*w+4,y*h-4)}
      }
    }
  }
  function grid(list,review=false){
    const rows=[]
    $('gGrid').replaceChildren()
    for(const f of list){
      const card=document.createElement('div'),canvas=document.createElement('canvas'),line=document.createElement('label'),check=document.createElement('input')
      card.className='body-review-frame'
      canvas.width=f.canvas.width;canvas.height=f.canvas.height;canvas.style.width='100%';canvas.style.height='auto'
      check.type='checkbox';check.checked=true
      line.append(check,document.createTextNode(f.t.toFixed(2)+' s'))
      card.append(canvas,line);$('gGrid').append(card)
      const proposal=review?f.proposal.map(p=>p?.slice()??null):null
      paint(canvas,f,proposal)
      if(review){
        canvas.style.touchAction='none';canvas.style.cursor='crosshair'
        let drag=null
        function coords(e){const r=canvas.getBoundingClientRect();return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)]}
        canvas.onpointerdown=e=>{
          if(!e.isPrimary||e.button!==0)return
          const p=coords(e),r=canvas.getBoundingClientRect(),pts=proposal.map((q,i)=>q||f.points[i])
          let best=-1,d=Infinity
          pts.forEach((q,i)=>{if(!q)return;const n=Math.hypot((q[0]-p[0])*r.width,(q[1]-p[1])*r.height);if(n<d){d=n;best=i}})
          if(best<0||d>(e.pointerType==='mouse'?24:35))return
          drag={index:best,id:e.pointerId,start:pts[best].slice(),p}
          canvas.setPointerCapture(e.pointerId)
        }
        canvas.onpointermove=e=>{
          if(!drag||e.pointerId!==drag.id)return
          const p=coords(e)
          proposal[drag.index]=drag.start.map((n,i)=>clamp(n+p[i]-drag.p[i]))
          paint(canvas,f,proposal)
        }
        canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>{drag=null}
      }
      rows.push({f,check,proposal})
    }
    function update(){
      const chosen=rows.filter(r=>r.check.checked)
      if(review){$('gAccept').disabled=!chosen.length;$('gAccept').onclick=()=>{modal.close();commit(chosen.map(r=>({index:r.f.index,points:r.proposal})))}}
      else {selected=chosen.map(r=>r.f);$('gSend').disabled=!enabled||!selected.length||pending;$('gManual').disabled=!selected.length||pending}
    }
    rows.forEach(r=>r.check.onchange=update);update()
  }
  function choose(){
    $('gIntro').textContent='选择最多 6 张关键帧。只有点击发送才会将截图交给 OpenAI API（可能产生费用）；请先检查画面中的人脸与路人。'
    $('gMethods').hidden=false;$('gReview').hidden=true;$('gGrid').inert=false
    grid(captures)
    status(enabled?'API 已配置。每次仅发送所选截图。':'未检测到本地 API 密钥配置，仍可手动修正。')
  }
  function review(list,usage){
    $('gIntro').textContent='青色为原始标点，紫色为建议。拖动关节点可手动微调；未返回的点不会自动修改。取消勾选可跳过。三维仅按原深度近似调整。'
    $('gMethods').hidden=true;$('gReview').hidden=false;$('gGrid').inert=false
    grid(list,true)
    status((usage?'本次用量：输入 '+usage.input_tokens+' / 输出 '+usage.output_tokens+' tokens。 ':'')+'仅应用你选中的修正。')
  }
  $('gBack').onclick=choose
  $('gManual').onclick=()=>review(selected.map(f=>({...f,proposal:f.points.map(p=>p?.slice()??null)})))
  $('gSend').onclick=async()=>{
    if(!enabled||pending||!selected.length)return
    const requested=selected.slice()
    pending=true;$('gGrid').inert=true;$('gSend').disabled=$('gManual').disabled=true
    status('GPT 正在核对截图…')
    try{
      const response=await fetch('/api/landmarks',{method:'POST',headers:{'Content-Type':'application/json','X-MotionLab':'1'},body:JSON.stringify({mode:'body',exercise,frames:requested.map(({id,image,points})=>({id,image,points}))}),signal,redirect:'error'})
      const data=await response.json()
      if(!response.ok)throw Error(data.error||'GPT 请求失败。')
      if(signal.aborted)return
      const suggestions=bodySuggestions(data,requested)
      if(!suggestions.some(f=>f.proposal.some(Boolean)))throw Error('没有可用的 GPT 标点，可手动修正。')
      review(suggestions,data.usage)
    }catch(e){if(!signal.aborted){pending=false;choose();status(e.message||'请求失败。')}}finally{pending=false}
  }
  try{
    const config=fetch('/api/landmarks',{signal,cache:'no-store'}).then(r=>r.ok?r.json():{}).catch(()=>({}))
    captures=await capture(video,reviewCandidates(frames,position),signal)
    enabled=(await config).enabled===true
    if(!signal.aborted)choose()
  }catch(e){if(!signal.aborted)status(e.message||'无法提取关键帧。')}
}
