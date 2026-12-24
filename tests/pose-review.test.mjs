import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BODY_IDS, reviewCandidates, bodySuggestions, projectionScale, applyPoseCorrections } from '../src/pose-review.js'
import { handleGPT } from '../scripts/gpt.mjs'
function frames(){
  const rows=[]
  for(let i=0;i<12;i++){
    const lm=Array.from({length:33},(_,j)=>({x:0.2+(j%4)*0.1,y:0.12+Math.floor(j/4)*0.09,z:0,visibility:0.9}))
    const w=lm.map(p=>({...p,x:2*p.x,y:2*p.y,z:0.2}))
    rows.push({t:i*0.1+(i>=8?1:0),lm,w})
  }
  return rows
}
test('candidate indices are unique, bounded, and include current time',()=>{
  const f=frames(), chosen=reviewCandidates(f,0.4)
  assert.equal(chosen.length,6)
  assert.equal(chosen[0].index,4)
  assert.equal(new Set(chosen.map(q=>q.index)).size,6)
})
test('review rejects duplicate frame identifiers and malformed landmarks',()=>{
  const selected=[{id:1,index:0,points:Array(12).fill(null)},{id:2,index:1,points:Array(12).fill(null)}]
  const p=Array(12).fill(null);p[0]=[0.2,0.5]
  assert.equal(bodySuggestions({frames:[{id:1,points:p},{id:1,points:p},{id:2,points:[[1,2]]}]},selected).length,0)
  assert.deepEqual(bodySuggestions({frames:[{id:2,points:p}]},selected)[0].proposal,p)
})
test('correction is bounded, preserves depth and input, and never crosses detection gaps',()=>{
  const f=frames(),original=JSON.stringify(f),p=Array(12).fill(null)
  p[4]=[f[7].lm[15].x+0.03,f[7].lm[15].y]
  assert.ok(Math.abs(projectionScale(f,1)-2)<1e-9)
  const out=applyPoseCorrections(f,[{index:7,points:p}],1)
  assert.equal(out.count,1)
  assert.ok(Math.abs(out.frames[7].lm[15].x-p[4][0])<1e-8)
  assert.ok(Math.abs(out.frames[7].w[15].x-f[7].w[15].x-0.06)<1e-8)
  assert.equal(out.frames[7].w[15].z,f[7].w[15].z)
  assert.equal(out.frames[8],f[8])
  assert.equal(JSON.stringify(f),original)
})
test('all six exercises use server-owned full body schema and never require a client key',async()=>{
  const image='data:image/jpeg;base64,'+btoa('\xff\xd8\xffmock\xff\xd9')
  const points=Array(BODY_IDS.length).fill(null);points[0]=[0.3,0.4]
  for(const exercise of ['squat','deadlift','bench','press','pullup','pushup']){
    const request=new Request('http://127.0.0.1:4173/api/landmarks',{method:'POST',headers:{'X-MotionLab':'1','Content-Type':'application/json'},body:JSON.stringify({mode:'body',exercise,frames:[{id:1,image,points}]})})
    const res=await handleGPT(request,{OPENAI_API_KEY:'test-only'},async(_,options)=>{
      const body=JSON.parse(options.body)
      assert.equal(body.text.format.name,'body_landmarks')
      assert.equal(body.store,false)
      assert.equal(body.input[0].content[1].image_url,image)
      return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({frames:[{id:1,points}]})}]}],usage:{input_tokens:400,output_tokens:100}})
    })
    assert.equal(res.status,200)
    assert.deepEqual(await res.json(),{frames:[{id:1,points}],usage:{input_tokens:400,output_tokens:100}})
  }
})
