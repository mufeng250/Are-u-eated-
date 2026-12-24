import { z } from "zod";
export const aiProviders={deepseek:{label:"DeepSeek",base:"https://api.deepseek.com",protocol:"chat"},botcf:{label:"BotCF",base:"https://botcf.com/v1",protocol:"auto"},custom:{label:"自定义兼容接口",base:"",protocol:"chat"}} as const;
export const personalAiInput=z.object({provider:z.enum(["deepseek","botcf","custom"]),base:z.string().trim().min(1).max(500),model:z.string().trim().min(1).max(100).regex(/^[\w.\-/:]+$/),protocol:z.enum(["chat","responses","auto"]),key:z.string().trim().min(8).max(4096).regex(/^[\x21-\x7e]+$/).optional()}).strict();
export type PersonalAiInput=z.infer<typeof personalAiInput>;
export type AiSettingsView={configured:boolean;provider?:PersonalAiInput["provider"];base?:string;model?:string;protocol?:PersonalAiInput["protocol"];testedAt?:string|null;error?:string};
