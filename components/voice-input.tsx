"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
type Phase = "idle" | "starting" | "listening" | "stopping";
const LIMIT = 1000;
const speechErrors: Record<string, string> = {
  "not-allowed": "麦克风权限未开启，请在浏览器网站设置中允许麦克风后重试。",
  "service-not-allowed": "当前浏览器未允许语音识别服务，请检查设置或换用 Chrome。",
  "audio-capture": "找不到可用麦克风，请检查设备连接和系统权限。",
  "no-speech": "没有听到清晰语音，请靠近麦克风再试一次。",
  network: "语音识别服务连接失败，请检查网络或使用键盘输入。",
  "language-not-supported": "当前浏览器的识别服务不支持中文，请使用支持中文的浏览器。",
  "language-unavailable": "中文语音识别暂不可用，请稍后重试。",
};

export function useVoiceInput(message: string, onText: (text: string) => void, scope: string, disabled: boolean) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const release = useCallback((abort: boolean) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const current = recognition.current;
    recognition.current = null;
    if (!current) return;
    current.onstart = current.onresult = current.onerror = current.onend = null;
    if (abort) {
      try { current.abort(); } catch { /* Recognition may already have ended. */ }
    }
  }, []);

  const cancel = useCallback(() => {
    release(true);
    setPhase("idle");
    setPreview(null);
    setError("");
  }, [release]);

  useEffect(() => {
    cancel();
    return () => release(true);
  }, [scope, cancel, release]);

  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);

  function toggle() {
    const current = recognition.current;
    if (current) {
      if (phase === "starting") { cancel(); return; }
      if (phase === "stopping") return;
      setPhase("stopping");
      clearTimeout(timer.current ?? undefined);
      timer.current = setTimeout(() => {
        cancel();
        setError("语音识别结束超时，已保留识别完成的文字。");
      }, 5000);
      try { current.stop(); } catch { cancel(); }
      return;
    }
    if (disabled) return;
    setError("");
    const browser = window as SpeechWindow;
    const Constructor = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Constructor) {
      setError("当前浏览器不支持语音识别，请使用支持该功能的 Chrome 等浏览器，或继续输入文字。");
      return;
    }
    if (message.length >= LIMIT) {
      setError("输入已达 1000 字，请先删减部分文字。");
      return;
    }
    let instance: Recognition;
    try { instance = new Constructor(); }
    catch {
      setError("当前浏览器无法初始化语音识别，请检查浏览器设置。");
      return;
    }
    recognition.current = instance;
    const base = message;
    const append = (spoken: string) =>
      (base + (base && spoken && !/\s$/.test(base) ? " " : "") + spoken).slice(0, LIMIT);
    let received = false;
    instance.lang = "zh-CN";
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;
    instance.onstart = () => {
      if (recognition.current !== instance) return;
      setPhase("listening");
      clearTimeout(timer.current ?? undefined);
      timer.current = setTimeout(() => {
        if (recognition.current !== instance) return;
        setPhase("stopping");
        timer.current = setTimeout(cancel, 5000);
        try { instance.stop(); } catch { cancel(); return; }
      }, 60000);
    };
    instance.onresult = ({ results }) => {
      if (recognition.current !== instance) return;
      const segments = Array.from(results);
      const finalText = segments.filter(result => result.isFinal).map(result => result[0].transcript).join("").trim();
      const allText = segments.map(result => result[0].transcript).join("").trim();
      if (finalText) {
        received = true;
        onText(append(finalText));
      }
      setPreview(append(allText));
    };
    instance.onerror = ({ error: code }) => {
      if (recognition.current !== instance) return;
      release(true);
      setPhase("idle");
      setPreview(null);
      if (code !== "aborted") setError(speechErrors[code] ?? "语音识别失败，请重试或直接输入文字。");
    };
    instance.onend = () => {
      if (recognition.current !== instance) return;
      release(false);
      setPhase("idle");
      setPreview(null);
      if (!received) setError("没有识别到文字，请重新说一次。");
    };
    setPhase("starting");
    try {
      timer.current = setTimeout(() => {
        cancel();
        setError("麦克风启动超时，请检查浏览器权限和网络。");
      }, 15000);
      instance.start();
    } catch {
      cancel();
      setError("无法启动麦克风，请检查浏览器权限后重试。");
    }
  }

  return { active: phase !== "idle", phase, value: preview ?? message, error, toggle, cancel };
}

type VoiceInput = ReturnType<typeof useVoiceInput>;

export function VoiceButton({ voice, disabled }: { voice: VoiceInput; disabled: boolean }) {
  const label = voice.phase === "starting" ? "取消语音输入" : voice.active ? "结束语音输入" : "语音输入";
  return (
    <button
      type="button"
      className={`voice-button${voice.active ? " voice-active" : ""}`}
      aria-label={label}
      aria-pressed={voice.active}
      title={voice.active ? label : "语音输入 · 由浏览器语音服务识别"}
      disabled={disabled || voice.phase === "stopping"}
      onClick={voice.toggle}
    >
      {voice.active ? <Square size={16} fill="currentColor" /> : <Mic size={19} />}
    </button>
  );
}

export function VoiceStatus({ voice }: { voice: VoiceInput }) {
  if (voice.error) return <p className="voice-status voice-error" role="alert">{voice.error}</p>;
  if (!voice.active) return null;
  return (
    <p className="voice-status" role="status">
      <span className="voice-dot" aria-hidden="true" />
      {voice.phase === "starting" ? "正在连接麦克风…" : voice.phase === "stopping" ? "正在整理识别结果…" : "正在聆听，说完点击麦克风按钮结束"}
    </p>
  );
}
