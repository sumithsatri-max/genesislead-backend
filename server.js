require("dotenv").config();
const express=require("express");
const cors=require("cors");
const helmet=require("helmet");
const rateLimit=require("express-rate-limit");
const mongoose=require("mongoose");
const nodemailer=require("nodemailer");

const app=express();
const PORT=process.env.PORT||5000;
app.set("trust proxy",1);

const origins=(process.env.FRONTEND_URL||"").split(",").map(x=>x.trim()).filter(Boolean);
app.use(helmet());
app.use(cors({origin:(origin,cb)=>{
  if(!origin || origins.length===0 || origins.includes(origin)) return cb(null,true);
  cb(new Error("Origin not allowed by CORS"));
}}));
app.use(express.json({limit:"100kb"}));
app.use(express.urlencoded({extended:true,limit:"100kb"}));
app.use("/api",rateLimit({windowMs:15*60*1000,limit:100,standardHeaders:"draft-8",legacyHeaders:false}));

const leadSchema=new mongoose.Schema({
  full_name:{type:String,required:true,trim:true,maxlength:120},
  designation:{type:String,trim:true,maxlength:120},
  business_email:{type:String,required:true,trim:true,lowercase:true,maxlength:200},
  phone:{type:String,required:true,trim:true,maxlength:40},
  country:{type:String,trim:true,maxlength:100},
  preferred_contact:{type:String,trim:true,maxlength:40},
  company:{type:String,required:true,trim:true,maxlength:180},
  website:{type:String,trim:true,maxlength:500},
  industry:{type:String,required:true,trim:true,maxlength:120},
  company_size:{type:String,trim:true,maxlength:50},
  target_market:{type:String,trim:true,maxlength:200},
  lead_target:{type:String,trim:true,maxlength:120},
  service:{type:String,required:true,trim:true,maxlength:120},
  lead_source:{type:String,trim:true,maxlength:200},
  sales_team:{type:String,trim:true,maxlength:120},
  goals:{type:String,required:true,trim:true,maxlength:4000},
  notes:{type:String,trim:true,maxlength:4000},
  status:{type:String,enum:["new","contacted","qualified","converted","closed"],default:"new"}
},{timestamps:true});
leadSchema.index({createdAt:-1});
leadSchema.index({status:1});
const Lead=mongoose.model("Lead",leadSchema);

const emailTransporter = process.env.SMTP_USER && process.env.SMTP_PASS
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST || "mail.privateemail.com",
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || "true") === "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    })
  : null;

async function sendLeadNotification(lead) {
  if (!emailTransporter || !process.env.LEAD_NOTIFICATION_EMAIL) {
    console.warn("Lead email notification is not configured; lead was still saved to MongoDB.");
    return;
  }

  const recipient = process.env.LEAD_NOTIFICATION_EMAIL;
  const lines = [
    "New GenesisLead enquiry",
    "",
    `Name: ${lead.full_name}`,
    `Designation: ${lead.designation || "-"}`,
    `Business email: ${lead.business_email}`,
    `Phone: ${lead.phone}`,
    `Country: ${lead.country || "-"}`,
    `Preferred contact: ${lead.preferred_contact || "-"}`,
    `Company: ${lead.company}`,
    `Website: ${lead.website || "-"}`,
    `Industry: ${lead.industry}`,
    `Company size: ${lead.company_size || "-"}`,
    `Target market: ${lead.target_market || "-"}`,
    `Lead target: ${lead.lead_target || "-"}`,
    `Service: ${lead.service}`,
    `Lead source: ${lead.lead_source || "-"}`,
    `Sales team: ${lead.sales_team || "-"}`,
    "",
    `Goals: ${lead.goals}`,
    `Notes: ${lead.notes || "-"}`,
    "",
    `Lead ID: ${lead._id}`,
    `Submitted: ${lead.createdAt}`
  ];

  await emailTransporter.sendMail({
    from: `GenesisLead <${process.env.SMTP_USER}>`,
    to: recipient,
    replyTo: lead.business_email,
    subject: `New lead: ${lead.company} — ${lead.service}`,
    text: lines.join("\n")
  });
}


const clean=(v,n=4000)=>v==null?"":String(v).trim().slice(0,n);
const emailOK=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

app.get("/api/health",(req,res)=>res.json({
  ok:true,service:"GenesisLead API",
  database:mongoose.connection.readyState===1?"connected":"disconnected"
}));

app.post("/api/leads",async(req,res)=>{
  try{
    const b=req.body||{};
    const lead={};
    for(const [k,n] of Object.entries({
      full_name:120,designation:120,business_email:200,phone:40,country:100,
      preferred_contact:40,company:180,website:500,industry:120,company_size:50,
      target_market:200,lead_target:120,service:120,lead_source:200,sales_team:120,
      goals:4000,notes:4000
    })) lead[k]=clean(b[k],n);
    lead.business_email=lead.business_email.toLowerCase();
    const required=["full_name","business_email","phone","company","industry","service","goals"];
    const missing=required.filter(k=>!lead[k]);
    if(missing.length) return res.status(400).json({ok:false,error:"Please complete all required fields.",missing});
    if(!emailOK(lead.business_email)) return res.status(400).json({ok:false,error:"Please provide a valid business email."});
    if(mongoose.connection.readyState!==1) return res.status(503).json({ok:false,error:"Lead database is temporarily unavailable."});
    const created=await Lead.create(lead);
    try { await sendLeadNotification(created); } catch (emailError) { console.error("Lead email notification failed:", emailError.message); }
    res.status(201).json({ok:true,message:"Lead enquiry received.",leadId:created._id});
  }catch(e){console.error(e);res.status(500).json({ok:false,error:"Unable to submit the enquiry right now."});}
});

app.get("/api/leads",async(req,res)=>{
  try{
    if(mongoose.connection.readyState!==1) return res.status(503).json({ok:false,error:"Database unavailable."});
    const limit=Math.min(Math.max(Number(req.query.limit)||25,1),100);
    const leads=await Lead.find().sort({createdAt:-1}).limit(limit).select("-__v");
    res.json({ok:true,leads});
  }catch(e){res.status(500).json({ok:false,error:"Unable to retrieve leads."});}
});

app.patch("/api/leads/:id/status",async(req,res)=>{
  try{
    const allowed=["new","contacted","qualified","converted","closed"];
    const status=clean(req.body?.status,30);
    if(!allowed.includes(status)) return res.status(400).json({ok:false,error:"Invalid status."});
    const lead=await Lead.findByIdAndUpdate(req.params.id,{status},{new:true}).select("-__v");
    if(!lead) return res.status(404).json({ok:false,error:"Lead not found."});
    res.json({ok:true,lead});
  }catch(e){res.status(500).json({ok:false,error:"Unable to update lead status."});}
});

app.use((err,req,res,next)=>{
  if(err.message==="Origin not allowed by CORS") return res.status(403).json({ok:false,error:"Origin not allowed."});
  res.status(500).json({ok:false,error:"Server error."});
});

async function start(){
  if(!process.env.MONGO_URI){console.error("MONGO_URI is missing.");process.exit(1);}
  try{
    await mongoose.connect(process.env.MONGO_URI);
    console.log("MongoDB connected.");
    app.listen(PORT,()=>console.log(`GenesisLead API running on http://localhost:${PORT}`));
  }catch(e){console.error("MongoDB connection failed:",e.message);process.exit(1);}
}
start();
