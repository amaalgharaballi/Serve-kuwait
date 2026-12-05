import pg from "pg";
import {clearAgentPause} from "../server/whatsapp/agent-admin.js";
import {isProduction} from "../server/security.js";

const args=process.argv.slice(2),index=args.indexOf("--phone");
if(index<0 || !args[index+1])throw Error("Use --phone with an international number.");
if(isProduction() && !args.includes("--confirm-production"))throw Error("Production requires --confirm-production.");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
try{
  const result=await clearAgentPause(pool,{phone:args[index+1],business:process.env.TELNYX_WHATSAPP_FROM});
  console.log(JSON.stringify({chat:"***"+args[index+1].slice(-4),...result}));
}catch{
  console.error("Pause reset failed; check the target environment and configuration.");
  process.exitCode=1;
}finally{await pool.end();}
