import {imageInfo} from './security.mjs';
// Generated formats only. Upload and reference validation stays raster-only.
export function resultInfo(data){
 if(data.length>=32&&/^GIF8[79]a$/.test(data.toString('ascii',0,6))&&data.at(-1)===0x3b){
  const width=data.readUInt16LE(6),height=data.readUInt16LE(8);
  if(width&&height&&width<=8192&&height<=8192&&width*height<=40000000)return {mime:'image/gif',ext:'gif',width,height};
 }
 const source=data.toString('utf8');
 if(/^\s*(?:<\?xml[^?]*\?>\s*)?<svg\b/i.test(source)){
  // No active SVG, DTD/entity expansion, embedded documents, external resources or CSS escapes.
  if(/<!|<\?(?!xml)|<(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed|audio|video|animate\w*|set|discard)\b|\bon[\w:-]+\s*=|\b(?:href|src)\s*=|@|\\|url\s*\(|&(?!(?:amp|lt|gt|quot|apos);)/i.test(source))throw new Error('SVG 包含活性内容或外部资源，请到上游核对原文件');
  const root=source.match(/<svg\b[^>]*>/i)?.[0]||'';
  const w=root.match(/\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i),h=root.match(/\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i),box=root.match(/\bviewBox\s*=\s*["']\s*[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)\s*["']/i);
  const width=Math.ceil(Number(w?.[1]||box?.[1]||300)),height=Math.ceil(Number(h?.[1]||box?.[2]||150));
  if(width>0&&height>0&&width<=8192&&height<=8192&&width*height<=40000000)return {mime:'image/svg+xml',ext:'svg',width,height};
  throw new Error('SVG 尺寸超出范围');
 }
 return imageInfo(data);
}
