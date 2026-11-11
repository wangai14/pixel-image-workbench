export function outputOptions(value={}){
 const fail=message=>{throw Object.assign(new Error(message),{status:400,definitive:true});};
 const format=value.output_format||'auto';
 if(!['auto','png','jpeg','webp','gif','svg'].includes(format))fail('请选择有效的输出格式');
 const options={};if(format!=='auto')options.output_format=format;
 for(const name of ['frame_count','frame_duration_ms']){
  const raw=value[name];if(raw===undefined||raw===null||raw==='')continue;
  if(format!=='gif')fail('帧参数仅用于 GIF');
  if(!/^\d+$/.test(String(raw))||!Number.isSafeInteger(Number(raw))||Number(raw)<1||Number(raw)>(name==='frame_count'?1000:60000))fail(name==='frame_count'?'GIF 帧数请输入 1–1000 的整数':'GIF 帧间隔请输入 1–60000 毫秒的整数');
  options[name]=Number(raw);
 }
 return options;
}
export function taskOutputOptions(task){let value={};try{value=JSON.parse(task.output_options||'{}');}catch{throw Object.assign(new Error('任务输出参数格式异常'),{definitive:true});}return outputOptions(value);}
