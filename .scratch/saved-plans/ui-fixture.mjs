// Isolated temporary preview for UI verification; it never contacts real AI services.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApplication} from '../../server.mjs';
import {samplePromptPlan} from '../../tests/fixtures/prompt-plan.mjs';

const tempRoot=path.resolve(tmpdir()),directory=await mkdtemp(path.join(tempRoot,'pf-plan-preview-'));
const app=createApplication({dataDir:directory,origin:'',allowedOrigins:[],generate:async()=>{throw new Error('Fixture has no image service');}});
await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+app.server.address().port;
let cookie='',csrf='';
async function post(route,body,extra={}){
 const response=await fetch(base+route,{method:'POST',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
 const data=await response.json();if(!response.ok)throw new Error('Fixture setup failed: '+data.error);return {response,data};
}
const setup=await post('/api/auth/setup',{name:'演示管理员',email:'fixture@example.test',password:'fixture-password-123'});
cookie=setup.response.headers.get('set-cookie').split(';')[0];csrf=setup.data.csrf;
await post('/api/settings',{baseUrl:'https://fixture.example.test/v1',apiKey:'fixture-only',model:'fixture-image',imageModels:['fixture-image'],editEnabled:true});
const plan=samplePromptPlan(),body={name:'杯子主图 · 日系',requirements:'商品保持原样，不加文字',plan,context:{creativeGoal:'marketing',mode:'t2i',referenceCount:0,aspectRatio:'3:4',resolution:'1K',imageModel:'fixture-image',outputLanguage:'ja'},references:[],prompts:['红色杯子放在浅灰色台面，柔和侧光突出杯耳，画面简洁，不增加文字。']};
const created=await post('/api/plans',body);plan.design.background='温暖的浅米色背景';
await post('/api/plans/'+created.data.id,{...body,baseVersion:1,plan,prompts:['红色杯子放在米色台面，侧光勾勒杯耳与轮廓，不增加文字。']});
console.log(JSON.stringify({url:base,fixtureEmail:'fixture@example.test',fixturePassword:'fixture-password-123'}));
async function shutdown(){await app.close();if(path.dirname(path.resolve(directory))!==tempRoot||!path.basename(directory).startsWith('pf-plan-preview-'))throw new Error('Unexpected temporary path');await rm(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
