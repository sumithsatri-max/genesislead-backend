require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");
const nodemailer = require("nodemailer");

const app = express();
const PORT = process.env.PORT || 5000;
app.set("trust proxy", 1);

const allowedOrigins = (process.env.FRONTEND_URL || "")
  .split(",").map(v => v.trim()).filter(Boolean);

app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    callback(new Error("Origin not allowed by CORS"));
  }
}));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-8",
  legacyHeaders: false
}));

const leadSchema = new mongoose.Schema({
  full_name: { type: String, required: true, trim: true, maxlength: 120 },
  designation: { type: String, trim: true, maxlength: 120 },
  business_email: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
  phone: { type: String, required: true, trim: true, maxlength: 40 },
  country: { type: String, trim: true, maxlength: 100 },
  preferred_contact: { type: String, trim: true, maxlength: 40 },
  company: { type: String, required: true, trim: true, maxlength: 180 },
  website: { type: String, trim: true, maxlength: 500 },
  industry: { type: String, required: true, trim: true, maxlength: 120 },
  company_size: { type: String, trim: true, maxlength: 50 },
  target_market: { type: String, trim: true, maxlength: 200 },
  lead_target: { type: String, trim: true, maxlength: 120 },
  service: { type: String, required: true, trim: true, maxlength: 120 },
  lead_source: { type: String, trim: true, maxlength: 200 },
  sales_team: { type: String, trim: true, maxlength: 120 },
  goals: { type: String, required: true, trim: true, maxlength: 4000 },
  notes: { type: String, trim: true, maxlength: 4000 },
  status: { type: String, enum: ["new","contacted","qualified","converted","closed"], default: "new" }
}, { timestamps: true });

const Lead = mongoose.model("Lead", leadSchema);

const clean = (v, max = 4000) => v == null ? "" : String(v).trim().slice(0, max);
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

function makeMailer() {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;

  const port = Number(process.env.SMTP_PORT || 465);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "mail.privateemail.com",
    port,
    secure: String(process.env.SMTP_SECURE || (port === 465)).toLowerCase() === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function sendLeadEmail(lead) {
  const transporter = makeMailer();
  if (!transporter) {
    console.warn("Email not configured: SMTP_USER or SMTP_PASS is missing.");
    return false;
  }

  const to = process.env.LEAD_NOTIFICATION_EMAIL || process.env.SMTP_USER;
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

  const text = [
    "NEW GENESISLEAD ENQUIRY",
    "",
    `Name: ${lead.full_name}`,
    `Designation: ${lead.designation || "-"}`,
    `Business email: ${lead.business_email}`,
    `Phone: ${lead.phone}`,
    `Country: ${lead.country || "-"}`,
    `Preferred contact: ${lead.preferred_contact || "-"}`,
    "",
    `Company: ${lead.company}`,
    `Website: ${lead.website || "-"}`,
    `Industry: ${lead.industry}`,
    `Company size: ${lead.company_size || "-"}`,
    `Target market: ${lead.target_market || "-"}`,
    `Lead target: ${lead.lead_target || "-"}`,
    "",
    `Service: ${lead.service}`,
    `Lead source: ${lead.lead_source || "-"}`,
    `Sales team: ${lead.sales_team || "-"}`,
    `Goals: ${lead.goals}`,
    `Notes: ${lead.notes || "-"}`,
    ""
  ].join("\n");

  await transporter.sendMail({
    from,
    to,
    replyTo: lead.business_email,
    subject: `New GenesisLead enquiry — ${lead.company}`,
    text
  });

  return true;
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "GenesisLead API",
    database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    emailConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS)
  });
});

app.post("/api/leads", async (req, res) => {
  try {
    const b = req.body || {};
    const lead = {};
    const fields = {
      full_name:120, designation:120, business_email:200, phone:40, country:100,
      preferred_contact:40, company:180, website:500, industry:120, company_size:50,
      target_market:200, lead_target:120, service:120, lead_source:200,
      sales_team:120, goals:4000, notes:4000
    };
    for (const [key, max] of Object.entries(fields)) lead[key] = clean(b[key], max);
    lead.business_email = lead.business_email.toLowerCase();

    const required = ["full_name","business_email","phone","company","industry","service","goals"];
    const missing = required.filter(k => !lead[k]);
    if (missing.length) return res.status(400).json({ ok:false, error:"Please complete all required fields.", missing });
    if (!validEmail(lead.business_email)) return res.status(400).json({ ok:false, error:"Please provide a valid business email." });
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ ok:false, error:"Lead database unavailable." });

    const created = await Lead.create(lead);

    let emailSent = false;
    try {
      emailSent = await sendLeadEmail(lead);
      console.log(`Lead ${created._id} saved. Email sent: ${emailSent}`);
    } catch (emailError) {
      console.error("Lead email failed:", emailError);
    }

    res.status(201).json({
      ok: true,
      message: "Lead enquiry received.",
      leadId: created._id,
      emailSent
    });
  } catch (error) {
    console.error("POST /api/leads:", error);
    res.status(500).json({ ok:false, error:"Unable to submit the enquiry right now." });
  }
});

app.get("/api/leads", async (req,res) => {
  try {
    if (mongoose.connection.readyState !== 1) return res.status(503).json({ok:false,error:"Database unavailable."});
    const limit = Math.min(Math.max(Number(req.query.limit)||25,1),100);
    const leads = await Lead.find().sort({createdAt:-1}).limit(limit).select("-__v");
    res.json({ok:true,leads});
  } catch {
    res.status(500).json({ok:false,error:"Unable to retrieve leads."});
  }
});

app.use((err, req, res, next) => {
  if (err.message === "Origin not allowed by CORS") return res.status(403).json({ok:false,error:"Origin not allowed."});
  res.status(500).json({ok:false,error:"Server error."});
});

async function start() {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is missing.");
    process.exit(1);
  }
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log("MongoDB connected.");
    app.listen(PORT, "0.0.0.0", () => console.log(`GenesisLead API running on port ${PORT}`));
  } catch (e) {
    console.error("MongoDB connection failed:", e.message);
    process.exit(1);
  }
}
start();
