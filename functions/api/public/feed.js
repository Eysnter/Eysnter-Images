import { onRequest as list } from './gallery.js'
const xml = value => String(value).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
export async function onRequest(context) {
  const {request}=context
  if(request.method!=='GET')return new Response(null,{status:405})
  const {origin}=new URL(request.url)
  const response=await list({...context, request:new Request(origin+'/api/public/list?recursive=true&type=image&count=30')})
  if(!response.ok)return response
  const {files}=await response.json()
  const entries=files.map(({name,metadata})=>{
    const link=xml(origin+'/file/'+name.split('/').map(encodeURIComponent).join('/'))
    const date=new Date(Number(metadata?.TimeStamp))
    const pub=Number.isFinite(date.getTime())?'<pubDate>'+date.toUTCString()+'</pubDate>':''
    return '<item><title>'+xml(name)+'</title><link>'+link+'</link><guid>'+link+'</guid>'+pub+'</item>'
  }).join('')
  return new Response('<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Photo Gallery</title><link>'+xml(origin)+'</link><description>Public photos</description>'+entries+'</channel></rss>',{headers:{'Content-Type':'application/rss+xml; charset=utf-8','Cache-Control':'no-store'}})
}
