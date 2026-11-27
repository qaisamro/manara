import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";

const origin = process.env.MANARA_BENCHMARK_ORIGIN ?? "http://127.0.0.1:5183";
const artifact = ".tools/phase3-resilience.json";
async function api(path, options={}) {
  const { method="GET", token, body } = options;
  const response = await fetch(origin+"/api"+path, {
    method, signal:AbortSignal.timeout(45000),
    headers:{accept:"application/json",...(token?{authorization:"Bearer "+token}:{}),...(body?{"content-type":"application/json"}:{})},
    body:body ? JSON.stringify(body) : undefined,
  });
  return {status:response.status, data:await response.json()};
}
async function login(alias) {
  const role=alias.startsWith("student") ? "student" : alias;
  const response=await api("/login",{method:"POST",body:{email:alias+"@manara.test",password:"ManaraDemo2026!",role}});
  assert.equal(response.status,200);
  return response.data.token;
}
const teacher=await login("teacher");
const readsOnly=process.argv.includes("--load-only") || process.argv.includes("--after-restart");
const [student,admin]=readsOnly ? [] : await Promise.all([login("student1"),login("admin")]);
const course=async()=> (await api("/courses/1",{token:teacher})).data;
const previous=JSON.parse(await readFile(".tools/phase3-live-results.json","utf8"));
const material=previous[0].material;
const path="/courses/1/materials/"+material+"/generation";
const metrics = data => ({
  questions:data.questions.length, materials:data.materials.length,
  packs:data.packs.length, exams:data.exams.length,
});
if (process.argv.includes("--after-restart")) {
  const result=JSON.parse(await readFile(artifact,"utf8"));
  assert.deepEqual(metrics(await course()),result.beforeRestart);
  assert.equal((await api(path+"/"+result.failedRun,{token:teacher})).data.status,"failed");
  result.afterRestart=metrics(await course());
  await writeFile(artifact,JSON.stringify(result,null,2));
  console.log(result);
} else {
  const result={};
  const seen=[];
  let index=0;
  await Promise.all(Array.from({length:6},async()=>{
    while (index++ < 18) {
      const start=performance.now();
      const response=await api("/courses/1",{token:teacher});
      seen.push({ms:Math.round(performance.now()-start),status:response.status});
    }
  }));
  const sorted=seen.map(row=>row.ms).sort((a,b)=>a-b);
  result.load={requests:seen.length,concurrency:6,http200:seen.filter(row=>row.status===200).length,
    p50Ms:sorted[Math.ceil(sorted.length*0.5)-1],p95Ms:sorted[Math.ceil(sorted.length*0.95)-1]};
  assert.equal(result.load.http200,18);
  if(process.argv.includes("--load-only")){
    const previousReport=JSON.parse(await readFile(artifact,"utf8"));
    previousReport.loadAfterLockFix=result.load;
    await writeFile(artifact,JSON.stringify(previousReport,null,2));
    console.log(result.load);
    process.exit(0);
  }
  assert.equal((await api("/admin/competition",{token:student})).status,403);
  assert.equal((await api(path,{method:"POST",token:student,body:{fresh:true,cloud_consent:true}})).status,403);
  result.forbiddenRequests=2;
  const staffCourse=await course();
  const studentCourse=(await api("/courses/1",{token:student})).data;
  assert.deepEqual(studentCourse.questions,[]);
  result.exams=[];
  for(const benchmark of previous) {
    const title="Live "+benchmark.subject;
    const spec=staffCourse.exams.find(exam=>exam.title===title);
    const version=studentCourse.exams.find(exam=>exam.title===title);
    const endpoint="/courses/1/versions/"+version.id+"/attempt";
    const start=await api(endpoint,{token:student,method:"POST",body:{}});
    assert.equal(start.status,200);
    assert(start.data.questions.every(question=>!("answer" in question) && !("quote" in question)));
    const question=start.data.questions.find(question=>question.kind==="open");
    const benchmarkAnswer=benchmark.questions.find(row=>row.text===question?.text)?.answer ?? "إجابة اختبارية مفتوحة";
    const saved=await api(endpoint,{token:student,method:"POST",body:{question_id:question.id,answer:benchmarkAnswer}});
    assert.equal(saved.data.answers[question.id],benchmarkAnswer);
    const submission=await api(endpoint,{token:student,method:"POST",body:{submit:true}});
    assert(submission.data.submitted);
    assert.equal(submission.data.score,null);
    const repeated=await api(endpoint,{token:student,method:"POST",body:{submit:true}});
    assert.equal(repeated.data.submitted,submission.data.submitted);
    const attempts=await api("/courses/1/exams/"+spec.id+"/results",{token:teacher});
    const attempt=attempts.data.find(row=>row.open.some(item=>item.id===question.id));
    assert(attempt);
    const grades=Object.fromEntries(attempt.open.map(item=>[item.id,item.id===question.id ? 1 : 0]));
    const release=await api("/courses/1/results/"+attempt.id,{token:teacher,method:"PATCH",body:{grades}});
    assert.equal(release.data.released,true);
    const marked=await api(endpoint,{token:student,method:"POST",body:{}});
    assert.equal(marked.data.score,1);
    result.exams.push({subject:benchmark.subject, reviewedOpenQuestions:attempt.open.length, releasedScore:marked.data.score});
  }
  const before=metrics(await course());
  const settings = (await api("/admin/settings",{token:admin})).data;
  const provider=settings.order.find(name=>settings.providers[name].configured && settings.providers[name].free_account_confirmed);
  assert(provider, "Configure a cloud provider for the resilience check");
  const model=settings.providers[provider].model;
  result.configured=Object.fromEntries(["groq","gemini","openrouter"].map(name=>[name,settings.providers[name].configured]));
  async function setModel(name) {
    const response = await api("/admin/settings",{token:admin,method:"PATCH",body:{provider,order:[provider],models:{[provider]:name}}});
    assert.equal(response.status,200);
  }
  try {
    await setModel("manara-missing-model-phase3:latest");
    const posted=await api(path,{method:"POST",token:teacher,body:{target:10,fresh:true,cloud_consent:true}});
    assert.equal(posted.status,202);
    result.failedRun=posted.data.id;
    for(let attempt=0;attempt<20;attempt++){
      await new Promise(resolve=>setTimeout(resolve,700));
      const response=await api(path+"/"+result.failedRun,{token:teacher});
      if(response.data.status==="failed"){result.failure=response.data.message;break;}
    }
    assert(result.failure);
    assert.deepEqual(metrics(await course()),before);
  } finally {
    await setModel(model);
  }
  const catalog=await api("/admin/ai/catalog?provider=openrouter",{token:admin});
  result.openrouterCatalog={status:catalog.status,models:catalog.data.models ?? []};
  result.beforeRestart=metrics(await course());
  await writeFile(artifact,JSON.stringify(result,null,2));
  console.log(result);
}
