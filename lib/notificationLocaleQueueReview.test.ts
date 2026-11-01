/** Independent synthetic review of real pure helpers and API request boundaries. No socket/native calls. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { createPushLocaleSynchronizer } from "./pushLocaleSync";
import { getRequestLocale, localizedRequestHeaders, setRequestLocaleAccessor } from "./requestLocale";
import { apiFetch, setAuthSessionAccessor, setApiRefreshHook, setOfflineModeAccessor } from "./api";
import type { Locale } from "./localeRegistry";
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (r?: unknown) => void; const promise = new Promise<T>((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }
const tick = async () => { for(let i=0;i<12;i++)await Promise.resolve(); };
const request = (locale: Locale, current = () => true, token = () => "synthetic-bearer") => ({ locale, pushToken: "synthetic-device", shouldContinue: current, getAuthToken: token });
beforeEach(() => { setRequestLocaleAccessor(() => "en"); setAuthSessionAccessor(null); setApiRefreshHook(null); setOfflineModeAccessor(null); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setRequestLocaleAccessor(() => "en"); setAuthSessionAccessor(null); setApiRefreshHook(null); setOfflineModeAccessor(null); });
describe("real metadata queue", () => {
 it("serializes in-flight writes and coalesces only the still-queued intermediate locales", async () => {
  const held=deferred<boolean>(); let active=0,maximum=0;
  const update=vi.fn(async (_a:string,_p:string,locale:Locale) => { active++; maximum=Math.max(maximum,active); try{return locale==="en"?await held.promise:true;}finally{active--;} });
  const q=createPushLocaleSynchronizer(update);const a=q.enqueue(request("en")); await tick();
  const b=q.enqueue(request("ar")),c=q.enqueue(request("pl")); await tick();expect(update).toHaveBeenCalledTimes(1);
  held.resolve(true); expect(await a).toBe(false);expect(await b).toBe(false);expect(await c).toBe(true);
  expect(update.mock.calls.map(c=>c[2])).toEqual(["en","pl"]);expect(maximum).toBe(1);
 });
 it("does not dispatch an invalid owner or a missing bearer", async () => {
  const update=vi.fn(async()=>true),q=createPushLocaleSynchronizer(update);
  expect(await q.enqueue(request("ja",()=>false))).toBe(false);
  expect(await q.enqueue({...request("ja"),getAuthToken:()=>null})).toBe(false);expect(update).not.toHaveBeenCalled();
 });
 it("rejects stale completion and stale queued owners, then permits the current owner", async () => {
  let owner="A";const held=deferred<boolean>(),update=vi.fn().mockReturnValueOnce(held.promise).mockResolvedValue(true),q=createPushLocaleSynchronizer(update);
  const a=q.enqueue(request("en",()=>owner==="A"));await tick();const stale=q.enqueue(request("ar",()=>owner==="A"));
  owner="B";held.resolve(true);expect(await a).toBe(false);expect(await stale).toBe(false);
  expect(await q.enqueue(request("ko",()=>owner==="B",()=>"same-bearer"))).toBe(true);
  expect(update.mock.calls.map(c=>c[2])).toEqual(["en","ko"]);
 });
 it("recovers from a rejected or explicitly failed write and reads the latest bearer", async () => {
  let bearer="old";const update=vi.fn().mockRejectedValueOnce(Error("Synthetic failure")).mockResolvedValueOnce(false).mockResolvedValue(true),q=createPushLocaleSynchronizer(update);
  expect(await q.enqueue(request("en"))).toBe(false);expect(await q.enqueue(request("ar"))).toBe(false);
  const pending=q.enqueue(request("hi",()=>true,()=>bearer));bearer="rotated";
  expect(await pending).toBe(true);expect(update.mock.calls[2][0]).toBe("rotated");
 });
 it("invalidates a pending write without presenting its late result as current", async () => {
  const held=deferred<boolean>(),update=vi.fn(()=>held.promise),q=createPushLocaleSynchronizer(update);
  const pending=q.enqueue(request("fr"));await tick();q.invalidate();held.resolve(true);expect(await pending).toBe(false);
 });
});
describe("real request locale and header helpers", () => {
 it.each([["es-MX","es-419"],["pt_BR","pt-BR"],["zh-CN","zh-Hans"],["zh-Hant","en"],["zh-TW","en"],["in-ID","id"],["ar-EG","ar"],["ko-KR","ko"],["hi-IN","hi"],["unknown","en"],[null,"en"]])("canonicalizes %s without implying traditional Chinese support", (input,expected) => {
  setRequestLocaleAccessor(()=>input);expect(getRequestLocale()).toBe(expected);
 });
 it("replaces all header casing variants while preserving auth and custom fields", () => {
  const original={"accept-language":"fr","ACCEPT-LANGUAGE":"ja","Accept-Language":"de",Authorization:"Bearer synthetic",Test:"kept"};
  expect(localizedRequestHeaders(original,"es-MX")).toEqual({Authorization:"Bearer synthetic",Test:"kept","Accept-Language":"es-419"});
  expect(original["accept-language"]).toBe("fr");expect(localizedRequestHeaders(undefined,"zh-Hant")).toEqual({"Accept-Language":"en"});
 });
 it("pins one locale for a 401 replay even if the app language changes during refresh", async () => {
  let locale="tr";setRequestLocaleAccessor(()=>locale);
  const session={generation:1,userId:"A",tenantId:"tenant-A",token:"old"};setAuthSessionAccessor(()=>session);
  const held=deferred<string|null>();setApiRefreshHook(()=>held.promise);
  const fetcher=vi.fn().mockResolvedValueOnce({status:401,ok:false}).mockResolvedValue({status:200,ok:true,json:async()=>({ok:true})});vi.stubGlobal("fetch",fetcher);
  const pending=apiFetch("/synthetic-locale",{token:"old",headers:{"accept-language":"ja"}});await tick();
  locale="pl";session.token="rotated";held.resolve("rotated");expect(await pending).toEqual({ok:true});
  expect(fetcher.mock.calls.map(c=>c[1].headers["Accept-Language"])).toEqual(["tr","tr"]);
  expect(fetcher.mock.calls.map(c=>c[1].headers.Authorization)).toEqual(["Bearer old","Bearer rotated"]);
  await apiFetch("/synthetic-locale",{token:"rotated"});expect(fetcher.mock.calls[2][1].headers["Accept-Language"]).toBe("pl");
 });
 it("does not replay the locale request across a same-bearer owner/tenant boundary", async () => {
  let session={generation:1,userId:"A",tenantId:"tenant-A",token:"same"};setAuthSessionAccessor(()=>session);
  const held=deferred<string|null>();setApiRefreshHook(()=>held.promise);
  const fetcher=vi.fn().mockResolvedValue({status:401,ok:false});vi.stubGlobal("fetch",fetcher);
  const pending=apiFetch("/synthetic-locale",{token:"same"});const assertion=expect(pending).rejects.toMatchObject({name:"SessionChangedError"});await tick();
  session={generation:2,userId:"B",tenantId:"tenant-B",token:"same"};held.resolve("same");await assertion;expect(fetcher).toHaveBeenCalledOnce();
 });
 it("releases the metadata queue after its real API five-second deadline even if fetch ignores abort", async () => {
  vi.useFakeTimers();const fetcher=vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValue({status:200,ok:true,json:async()=>({success:true})});vi.stubGlobal("fetch",fetcher);
  const q=createPushLocaleSynchronizer(async(token,pushToken,locale)=>{
   const data=await apiFetch<{success:boolean}>("/devices/push-token/locale",{method:"PATCH",token,timeoutMs:5000,body:JSON.stringify({token:pushToken,locale})});return data.success;
  });
  const a=q.enqueue(request("en"));await tick();const b=q.enqueue(request("ar"));await vi.advanceTimersByTimeAsync(4999);expect(fetcher).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);expect(await a).toBe(false);expect(await b).toBe(true);
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);expect(fetcher).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
 });
});


describe("HeadersInit compatibility counterexample", () => {
 const shapes: Array<{name:string;headers:RequestInit["headers"]}> = [
  {name:"record",headers:{"X-Trace":"kept","accept-language":"ja"}},
  {name:"tuple array",headers:[["X-Trace","kept"],["accept-language","ja"]]},
  {name:"Headers instance",headers:new Headers({"X-Trace":"kept","accept-language":"ja"})},
 ];
 it.each(shapes)("preserves $name headers on the actual API request", async ({headers}) => {
  setRequestLocaleAccessor(()=>"tr");
  const fetcher=vi.fn().mockResolvedValue({status:200,ok:true,json:async()=>({ok:true})});vi.stubGlobal("fetch",fetcher);
  await apiFetch("/synthetic-locale",{headers});
  const actual=new Headers(fetcher.mock.calls[0][1].headers);
  expect(actual.get("X-Trace")).toBe("kept");expect(actual.get("Accept-Language")).toBe("tr");
  expect([...actual.keys()]).not.toContain("0");
 });
});
