// Explicit manual evaluation only; never invoked by npm test. No image generation.
// Stage names label the currently checked-out code; they do not select a revision.
// A "before" run must happen before editing, or in a checkout of the baseline.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {openStoreReadOnly} from '../../lib/store.mjs';
import {textServiceConfig} from '../../lib/text-service.mjs';
import {imageInfo} from '../../lib/security.mjs';
import {planCompatiblePrompt} from '../../lib/provider.mjs';
import {planningMessages,compilePromptPlan} from '../../lib/prompt-plan.mjs';

const stage=process.argv[2];
if(!['before','after'].includes(stage)||!process.env.PF_EVAL_IMAGE)throw new Error('Use before/after with PF_EVAL_IMAGE set to the chosen reference');
const store=openStoreReadOnly('data'),config=textServiceConfig(store.db.prepare('SELECT * FROM settings WHERE id=1').get(),store.key);store.db.close();
const data=await readFile(process.env.PF_EVAL_IMAGE),ref={role:'reference',mime:imageInfo(data).mime,data};
const prompt='保留这款黑色连衣裙，做一张有吸引力的日系电商营销主图。突出看得见的领口、袖子与裙摆特点，背景和构图重新设计，不照搬产品图。不加价格，不编造材质成分、功能或优惠。';
const context={creativeGoal:'marketing',mode:'i2i',referenceCount:1,outputLanguage:'ja',targetPlatform:'independent',aspectRatio:'3:4',resolution:'1K',imageModel:'gpt-image-2.5-sunburst',goalOptions:{marketingStyle:'cod'}};
const started=Date.now(),plan=await planCompatiblePrompt(config,prompt,[ref],context),compiled=compilePromptPlan(plan,prompt,context);
const result={stage,model:config.text_model,elapsedMs:Date.now()-started,systemChars:planningMessages(prompt,context,[ref])[0].content.length,promptChars:compiled.prompt.length,brief:prompt,context,plan,prompt:compiled.prompt};
const dir=path.resolve('backups/prompt-art-direction-eval-20261025');await mkdir(dir,{recursive:true});
await writeFile(path.join(dir,stage+'.json'),JSON.stringify(result,null,2),{flag:'wx'});
console.log(JSON.stringify({...result,prompt:undefined},null,2));
