// This choice controls requested picture copy, not the language of editing instructions.
export const outputLanguages=Object.freeze([
  ['zh-CN','简体中文','cn'],['zh-TW','繁体中文','cn'],['en','英语','gb'],['ja','日语','jp'],
  ['ko','韩语','kr'],['de','德语','de'],['fr','法语','fr'],['ar','阿拉伯语','ae'],
  ['ru','俄语','ru'],['th','泰语','th'],['id','印尼语','id'],['vi','越南语','vn'],
  ['ms','马来语','my'],['es','西班牙语','es'],['pt','葡萄牙语','pt'],['pt-BR','巴西葡萄牙语','br']
].map(([value,label,flag])=>Object.freeze({value,label,flag})));

export function outputLanguage(value=''){
  // Existing tasks and API clients without a selection retain their original behavior.
  if(value==='')return null;
  const language=typeof value==='string'&&outputLanguages.find(item=>item.value===value);
  if(!language)throw Object.assign(new Error('语言要求无效，请从语言列表选择'),{status:400});
  return language;
}

export function withOutputLanguagePrompt(prompt,value=''){
  const language=outputLanguage(value);
  if(!language)return prompt;
  return prompt+'\n\n【图片文案语言要求：'+language.label+'】\n'+
    '仅在用户要求新增或改写画面文案、且原文未明确该文案语言时，使用'+language.label+'，措辞自然、简短。'+
    '用户原文明确指定的语言、逐字保留的文字、品牌名和 Logo 优先，不翻译或改写。'+
    '用户要求无字、只换装、只换背景或没有要求新增文字时，不因选择语言而增加标题、标签或其他可见文字。'+
    (language.value==='ar'?'阿拉伯语文案使用从右向左的自然排版。':'')+'语言名称及这些说明不作为画面文字。';
}
