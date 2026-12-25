import { loadEnvConfig } from "@next/env";
import { strict as assert } from "node:assert";
import { getMenu } from "../lib/db";
import { filterMenu } from "../lib/engine";
import { effectiveSpice,isDrinkWithoutSpice } from "../lib/spice";
import { planBundles } from "../lib/bundle-engine";
import { defaultConstraints } from "../lib/types";
loadEnvConfig(process.cwd());
async function main(){
 for(const mode of ["live","demo"] as const){
  const menu=await getMenu(mode),c={...defaultConstraints,budget:30,spice:"none" as const};
  const strict=filterMenu(menu,c),accepted=filterMenu(menu,{...c,allowUnknownSpice:true});
  assert(strict.every(d=>effectiveSpice(d)==="none"||isDrinkWithoutSpice(d)));
  assert(accepted.every(d=>effectiveSpice(d)===null||effectiveSpice(d)==="none"));
  assert(strict.some(isDrinkWithoutSpice));assert(accepted.length>strict.length);
  if(mode==="live")assert(strict.some(d=>d.category==="main"&&d.spice==="none"));
  const bundles=planBundles(menu,{...c,allowUnknownSpice:true},{main:1,snack:1,drink:1,soup:0,dessert:0},mode);
  assert(bundles.candidates.length>0);assert(bundles.candidates.every(b=>b.totalCents<=3000&&b.items.every(i=>effectiveSpice(i.dish)===null||effectiveSpice(i.dish)==="none")));
  console.log(`PASS ${mode}: ${strict.length} strict matches (including separate drinks), ${accepted.length} explicit pending matches, ${bundles.candidates.length} valid main+snack+drink combinations within ¥30.`);
 }
 console.log("Read-only checks passed. No menu writes or AI calls.");
}
main().catch(()=>{console.error("Spice check failed; inspect menu configuration and filters. No credentials printed.");process.exitCode=1;});
