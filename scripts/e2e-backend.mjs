import {spawn} from "node:child_process";
import {mkdirSync, mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const storage = process.env.LARAVEL_STORAGE_PATH || mkdtempSync(join(tmpdir(), "manara-e2e-"));
for (const path of ["framework/cache", "framework/sessions", "framework/views"]) {
  mkdirSync(join(storage, path), {recursive:true});
}
const env = {...process.env, LARAVEL_STORAGE_PATH:storage, MANARA_AI_PROVIDER:process.env.MANARA_E2E_PROVIDER ?? "demo"};
const children = [
  spawn("php", ["-d","variables_order=EGPCS","artisan","queue:work","database","--sleep=1","--tries=1"], {env,stdio:"inherit"}),
  spawn("php", ["-d","variables_order=EGPCS","-d","opcache.enable=0","-S","127.0.0.1:8001","-t","public","public/index.php"], {env,stdio:"inherit"}),
];
function stop(code) {
  for (const child of children) child.kill();
  process.exitCode = code;
}
for (const event of ["SIGINT","SIGTERM"]) process.on(event,()=>stop(0));
for (const child of children) {
  child.on("exit",code=>stop(code??0));
  child.on("error",error=>{console.error(error.message);stop(1);});
}

