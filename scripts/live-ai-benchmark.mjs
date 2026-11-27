import {readFile,writeFile,mkdir} from "node:fs/promises";
import {randomUUID} from "node:crypto";

const origin=process.env.MANARA_BENCHMARK_ORIGIN ?? "http://127.0.0.1:5175";
const provider=process.env.MANARA_BENCHMARK_PROVIDER ?? "groq";
if(!["groq","gemini","openrouter"].includes(provider)) throw new Error("Unsupported benchmark provider");
const primary=process.env.MANARA_BENCHMARK_MODEL ?? (provider==="groq" ? "openai/gpt-oss-20b" : null);
if(!primary) throw new Error("Set MANARA_BENCHMARK_MODEL for the selected provider");
const phase3=process.env.MANARA_BENCHMARK_PHASE === "3";
const secondary=process.env.MANARA_BENCHMARK_COMPARE ?? (provider==="groq" ? "openai/gpt-oss-120b" : primary);
const reports=[];
const target=Number(process.env.MANARA_BENCHMARK_TARGET ?? (phase3 ? 10 : 2));
const outputFile=process.env.MANARA_BENCHMARK_OUTPUT ?? (phase3 ? "phase3-live-results.json" : "live-ai-results.json");
const fixtureDir=new URL("../backend/tests/fixtures/live-ai/",import.meta.url);
const resultDir=new URL("../.tools/",import.meta.url);
await mkdir(resultDir,{recursive:true});
async function api(path,{method="GET",token,body}={}){
  const form=body instanceof FormData;
  const response=await fetch(origin+"/api"+path,{method,headers:{
    Accept:"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(body&&!form?{"Content-Type":"application/json"}:{})
  },body:form?body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(185000)});
  const data=await response.json().catch(()=>null);
  if(!response.ok) throw new Error(method+" "+path+" HTTP "+response.status+" "+(data?.message??""));
  return data;
}
function login(alias){const role=alias.startsWith("student") ? "student" : alias;return api("/login",{method:"POST",body:{email:alias+"@manara.test",password:"ManaraDemo2026!",role}}).then(data=>data.token)}
const [teacher,student,admin]=await Promise.all([login("teacher"),login("student1"),login("admin")]);
const useModel=model=>api("/admin/settings",{method:"PATCH",token:admin,body:{provider,order:[provider],models:{[provider]:model},limits:{[provider]:100}}});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const installed=(await api("/admin/ai/catalog?provider="+provider,{token:admin})).models;
if(!installed.includes(primary))throw new Error("Model not available: "+primary);
const fixtures=phase3 ? [
  {file:"phase3-water.txt",label:"دورة الماء",query:"ما دور التبخر في دورة الماء؟",expected:"التبخر"},
  {file:"phase3-light.txt",label:"خصائص الضوء",query:"ماذا يحدث عند انعكاس الضوء؟",expected:"الانعكاس"},
  {file:"phase3-maps.txt",label:"قراءة الخرائط",query:"كيف نستخدم مقياس الرسم في الخريطة؟",expected:"مقياس"},
] : [
  {file:"sql.txt",label:"معاملات SQL",query:"كيف تُستخدم معاملات SQL وROLLBACK في تحويل رصيد؟",expected:"ROLLBACK"},
  {file:"programming.txt",label:"أساسيات البرمجة",query:"How does a counter prevent a while loop from running indefinitely?",expected:"counter"},
  {file:"networking.txt",label:"أساسيات الشبكات",query:"ما دور DNS في ترجمة اسم المضيف؟",expected:"DNS"},
];
const targetFiles=process.env.MANARA_BENCHMARK_CASES?.split(",").filter(Boolean);
const selected=targetFiles ? fixtures.filter(test=>targetFiles.includes(test.file)) : fixtures;
if(!selected.length)throw new Error("No benchmark fixtures matched the requested names.");
if(targetFiles){
  const previous=JSON.parse(await readFile(new URL(outputFile,resultDir),"utf8").catch(()=>"[]"));
  reports.push(...previous.filter(row=>row.compare || row.model!==primary || !selected.some(test=>test.label===row.subject)));
}
async function exercise(model,test,compare=false){
  const report={model,subject:test.label,compare};
  reports.push(report);
  const runTag=randomUUID().slice(0,8);
  const phases=new Set();
  let topic=test.label+" "+runTag;
  try{
    const content=await readFile(new URL(test.file,fixtureDir),"utf8")+"\n"+runTag;
    const form=new FormData();
    form.set("title",test.label);form.set("topic",topic);
    form.set("file",new Blob([content],{type:"text/plain"}),test.file);
    const material=await api("/courses/1/materials",{method:"POST",token:teacher,body:form});
    report.material=material.id;
    const path="/courses/1/materials/"+material.id+"/generation";
    const start=performance.now();
    const job=await api(path,{method:"POST",token:teacher,body:{fresh:true,cloud_consent:true,target}});
    report.run=job.id;
    let result;
    for(let i=0;i<105;i++){
      await sleep(2400);
      result=await api(path+"/"+job.id,{token:teacher});
      phases.add(result.progress);
      if(["completed","failed","cancelled"].includes(result.status)) break;
    }
    report.queueMs=Math.round(performance.now()-start);
    report.phases=[...phases];
    report.status=result?.status;report.generation=result?.result;
    if(result?.result?.provider!==provider||result?.result?.cached)throw new Error(result?.message??"Live generation was not verified");
    const course=await api("/courses/1",{token:teacher});
    const questions=course.questions.filter(q=>q.topic===topic && q.provider===provider);
    const drafts=questions.filter(q=>q.status==="draft");
    report.questions=questions.map(({text,answer,source,quote,status,kind,level})=>({text,answer,source,quote,status,kind,level}));
    const models=(await (await fetch(local+"/api/ps")).json()).models;
    report.residency=models.map(({name,size,size_vram})=>({name,size,size_vram}));
    if (compare) return;
    if (process.env.MANARA_BENCHMARK_GENERATION_ONLY==="1") {
      report.complete=true;
      return;
    }
    if(!drafts.length||!result.result.pack)throw new Error("A draft and a study pack are required");
    await api("/courses/1/questions/review",{method:"POST",token:teacher,body:{ids:drafts.map(q=>q.id),status:"approved"}});
    const counts={"الاستعلام":{"فهم":2,"تطبيق":2,"تحليل":1},"الربط":{"فهم":2,"تطبيق":2,"تحليل":1},"التجميع":{"فهم":1,"تطبيق":2,"تحليل":1},[topic]:{[drafts[0].level]:1}};
    const exam=await api("/courses/1/exams",{method:"POST",token:teacher,body:{title:"Live "+test.label,minutes:30,points:2,students:5,counts}});
    const analytics=await api("/courses/1/exams/"+exam.id+"/analytics",{token:teacher});
    report.exam={versions:analytics.versions.length,sizes:analytics.versions.map(row=>row.ids.length),jaccard:analytics.jaccard};
    const tutorStart=performance.now();
    for(let level=1;level<=2;level++){
      report.tutor=await api("/courses/1/chat",{method:"POST",token:student,body:{query:test.query}});
      if(report.tutor.mode==="live" && report.tutor.sources.length)break;
    }
    report.tutorMs=Math.round(performance.now()-tutorStart);
    if(report.tutor.mode!=="live" || !report.tutor.sources.length)throw new Error("Live grounded tutor was not verified");
    await api("/courses/1/packs/"+result.result.pack,{method:"PATCH",token:teacher,body:{}});
    const pack=await api("/courses/1/packs/"+result.result.pack,{token:student});
    report.pack={cards:pack.content.cards.length,practice:pack.content.practice.length};
    report.complete=true;
  }catch(error){report.error=error.message}
  finally{
    await writeFile(new URL(outputFile,resultDir),JSON.stringify(reports,null,2));
    console.log(JSON.stringify({model,subject:test.label,status:report.status,drafts:report.generation?.drafts,generationMs:report.generation?.milliseconds,tutor:report.tutor?.mode,complete:report.complete,error:report.error}));
  }
}
await useModel(primary);
for(const test of selected)await exercise(primary,test);
if(secondary!==primary&&installed.includes(secondary)){
  await useModel(secondary);
  await exercise(secondary,fixtures[0],true);
}
await useModel(primary);
if(!selected.every(test=>reports.some(row=>row.subject===test.label && row.model===primary && row.complete)))process.exitCode=1;


