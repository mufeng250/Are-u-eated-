"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import AiSettingsDialog from "./ai-settings-dialog";
import type { AiSettingsView } from "@/lib/ai-settings-types";
import EmailLogin, { userApi, type Viewer } from "./email-login";
import type { AgentResult } from "@/lib/agent/types";
import type { Composition } from "@/lib/meal-types";
import type { Constraints } from "@/lib/types";

type AgentView = {
  owner: string | undefined; mode: "live" | "demo"; fulfillment: "pickup" | "delivery";
  result: AgentResult | null; composition: Composition; constraints: Constraints;
  message: string; avoidText: string; allergyText: string; scroll: number;
  recommendationType: "single" | "bundle";
};
type UserState = {
  agentReturn: React.RefObject<AgentView | null>;
  aiSettings: AiSettingsView|null;
  aiReady: boolean;
  apiOpen: boolean;
  aiBusy: boolean;
  setAiBusy:(busy:boolean)=>void;
  openApi:()=>void;
  loginOpen: boolean;
  user: Viewer | null;
  ready: boolean;
  error: string;
  refresh: () => Promise<void>;
  openLogin: () => void;
  logout: () => Promise<void>;
};
const UserContext = createContext<UserState | null>(null);
export function useViewer() {
  const context = useContext(UserContext);
  if (!context) throw new Error("UserProvider is required");
  return context;
}
export default function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Viewer | null>(null),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [login, setLogin] = useState(false);
  const [apiOpen,setApiOpen]=useState(false),[aiBusy,setAiBusy]=useState(false);
  const [aiState,setAiState]=useState<{owner:string;data:AiSettingsView}|null>(null);
  const owner=user?.id||null,ownerRef=useRef(owner),aiVersion=useRef(0);
  ownerRef.current=owner;
  // Only keep the last meal in this tab's memory while navigating into a dish.
  const agentReturn = useRef<AgentView | null>(null);
  useEffect(() => { agentReturn.current = null; }, [owner]);
  const refreshAi=useCallback(async()=>{
    const version=++aiVersion.current;
    if(!owner){setAiState(null);return;}
    try{const data=await userApi("/api/ai-settings");if(ownerRef.current===owner&&version===aiVersion.current)setAiState({owner,data});}
    catch{if(ownerRef.current===owner&&version===aiVersion.current)setAiState({owner,data:{configured:false,error:"个人API状态读取失败，可打开设置重新读取。"}});}
  },[owner]);
  useEffect(()=>{setApiOpen(false);setAiBusy(false);void refreshAi();const update=()=>void refreshAi();window.addEventListener("focus",update);return()=>window.removeEventListener("focus",update);},[refreshAi]);
  const authVersion=useRef(0);
  const refresh = useCallback(async () => {
    const version=++authVersion.current;
    try {
      const data = await userApi("/api/auth/session");
      if(version!==authVersion.current)return;
      setUser(data.user);
      setError("");
    } catch (e) {
      if(version===authVersion.current)setError(e instanceof Error ? e.message : "登录状态读取失败。");
    } finally {
      if(version===authVersion.current)setReady(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const update = () => void refresh();
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, [refresh]);
  async function logout() {
    authVersion.current++;aiVersion.current++;
    await userApi("/api/auth/session", { method: "DELETE" });
    authVersion.current++;
    setUser(null);
    setError("");
  }
  return (
    <UserContext.Provider
      value={{
        agentReturn,
        aiSettings:aiState?.owner===owner?aiState!.data:null,
        aiReady:!owner||aiState?.owner===owner,
        apiOpen,aiBusy,setAiBusy,
        openApi:()=>{if(!owner)setLogin(true);else setApiOpen(true);},
        loginOpen: login,
        user,
        ready,
        error,
        refresh,
        openLogin: () => setLogin(true),
        logout,
      }}
    >
      {children}
      {apiOpen&&owner&&<AiSettingsDialog key={owner} onClose={()=>setApiOpen(false)} onSaved={refreshAi}/>}
      {login && (
        <EmailLogin
          onClose={() => setLogin(false)}
          onLogin={(value) => {
            authVersion.current++;
            setUser(value);
            setReady(true);
            setError("");
          }}
        />
      )}
    </UserContext.Provider>
  );
}
