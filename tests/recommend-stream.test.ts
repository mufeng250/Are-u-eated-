import { describe,it,expect,vi } from "vitest";
import { readRecommendation } from "../lib/recommend-stream";
import { defaultConstraints } from "../lib/types";
const result={status:"ok",mode:"demo",engine:"rules",message:"完成",items:[],constraints:defaultConstraints,seenIds:[],suggestions:[]};
const response=(text:string)=>new Response(text,{headers:{"Content-Type":"text/event-stream"}});
describe("推荐进度流",()=>{
  it("支持UTF8与CRLF跨任意字节拆分，忽略心跳",async()=>{
    const bytes=new TextEncoder().encode(': keep-alive\r\n\r\nevent: progress\r\ndata: {"stage":"filtering","label":"正在筛选菜单","engine":"rules"}\r\n\r\nevent: result\r\ndata: '+JSON.stringify(result)+'\r\n\r\n');let cursor=0;
    const stream=new ReadableStream({pull(c){if(cursor===bytes.length)c.close();else c.enqueue(bytes.slice(cursor,cursor+=1));}}),progress=vi.fn();
    expect(await readRecommendation(new Response(stream,{headers:{"Content-Type":"text/event-stream"}}),progress,new AbortController().signal)).toEqual(result);
    expect(progress.mock.calls[0][0].label).toBe("正在筛选菜单");
  });
  it("错误包含失败阶段，未返回完整结果的断流不能伪装成功",async()=>{
    await expect(readRecommendation(response('event: error\ndata: {"stage":"composing","message":"模型超时"}\n\n'),()=>{},new AbortController().signal)).rejects.toMatchObject({message:"模型超时",stage:"composing"});
    await expect(readRecommendation(response('event: progress\ndata: {"stage":"filtering","label":"筛选","engine":"rules"}\n\n'),()=>{},new AbortController().signal)).rejects.toMatchObject({stage:"filtering"});
  });
  it("非法阶段、损坏JSON和非法结果均拒绝",async()=>{
    for(const text of ['event: progress\ndata: {"stage":"thinking","label":"fake","engine":"ai"}\n\n','event: result\ndata: broken\n\n','event: result\ndata: {"ok":true}\n\n'])await expect(readRecommendation(response(text),()=>{},new AbortController().signal)).rejects.toThrow();
  });
  it("取消会释放读取锁并拒绝迟到结果",async()=>{
    const controller=new AbortController(),cancel=vi.fn();
    const stream=new ReadableStream({cancel});const promise=readRecommendation(new Response(stream,{headers:{"Content-Type":"text/event-stream"}}),()=>{},controller.signal);
    controller.abort();await expect(promise).rejects.toMatchObject({name:"AbortError"});expect(cancel).toHaveBeenCalled();
  });
  it("兼容旧JSON接口并显示HTTP失败",async()=>{
    expect(await readRecommendation(Response.json(result),()=>{},new AbortController().signal)).toEqual(result);
    await expect(readRecommendation(Response.json({error:"来源无效"},{status:403}),()=>{},new AbortController().signal)).rejects.toThrow("来源无效");
  });
});
