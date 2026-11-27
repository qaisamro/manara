import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile,writeFile} from "node:fs/promises";

const origin = "http://127.0.0.1:5186";
const reportFile = ".tools/phase3-interruption.json";
let token;
async function api(path, method="GET", body) {
  const response = await fetch(origin+"/api"+path, {
    method, signal:AbortSignal.timeout(30000),
    headers:{accept:"application/json","content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},
    body:body === undefined ? undefined : JSON.stringify(body),
  });
  const payload=await response.json();
  if(!response.ok) throw new Error(path+" HTTP "+response.status+" "+(payload?.message ?? ""));
  return payload;
}
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
token=(await api("/login","POST",{email:"teacher@manara.test",password:"ManaraDemo2026!",role:"teacher"})).token;
if(process.argv.includes("--resume")) {
  const report=JSON.parse(await readFile(reportFile,"utf8"));
  const progressPath="/courses/1/materials/"+report.material+"/generation/"+report.run;
  let row;
  const observed=new Set();
  for(let attempt=0;attempt<100;attempt++){
    row=await api(progressPath);
    observed.add(row.status+":"+row.progress);
    if(["completed","failed","cancelled"].includes(row.status))break;
    await wait(1550);
  }
  assert.equal(row.status,"completed",row.message);
  assert(["groq","gemini","openrouter"].includes(row.result.provider));
  assert.equal(row.result.cached,false);
  assert.equal(row.result.drafts,10);
  const course=await api("/courses/1");
  const questions=course.questions.filter(q=>q.topic===report.topic);
  assert.equal(questions.length,10);
  assert.equal(new Set(questions.map(q=>q.text)).size,10);
  assert.equal(course.packs.filter(pack=>pack.material_id===report.material).length,1);
  Object.assign(report,{afterRestart:[...observed],drafts:questions.length,packs:1,result:row.result});
  await writeFile(reportFile,JSON.stringify(report,null,2));
  console.log({run:report.run,activeBeforeRestart:report.activeBeforeRestart,drafts:report.drafts,packs:report.packs});
} else {
  const topic="دورة الماء · استعادة "+randomUUID().slice(0,8);
  const text=await readFile("backend/tests/fixtures/live-ai/phase3-water.txt","utf8");
  const material=await api("/courses/1/materials","POST",{title:"التحقق من استعادة التوليد",topic,text});
  const path="/courses/1/materials/"+material.id+"/generation";
  const body={fresh:true,cloud_consent:true,target:10};
  const request=await api(path,"POST",body);
  const replay=await api(path,"POST",body);
  assert.equal(request.id,replay.id);
  for(let attempt=0;attempt<18;attempt++){
    const row=await api(path+"/"+request.id);
    if(row.status==="running" && row.progress===45){
      await writeFile(reportFile,JSON.stringify({topic,material:material.id,run:request.id,activeBeforeRestart:row.progress,duplicatePostSameRun:true},null,2));
      console.log("Interrupted while generation was active",request.id,row.progress);
      process.exit(0);
    }
    await wait(500);
  }
  throw new Error("The generation was not observed at the model stage.");
}
