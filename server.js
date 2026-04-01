require("dotenv").config();
const express = require("express");
const axios = require("axios");
const cron = require("node-cron");
const mongoose = require("mongoose");
const cors = require("cors");

const Stock = require("./models/StockSignal");

const app = express();
app.use(cors());
app.use(express.json());

// ===== DB =====
mongoose.connect(process.env.MONGO_URI)
.then(()=>console.log("MongoDB connected"))
.catch(console.error);

// ===== CONFIG =====
const FMP = process.env.FMP_API_KEY;
const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// ===== SAFE FETCH =====
const safeGet = async (url) => {
  try {
    const res = await axios.get(url);
    return res.data;
  } catch {
    return null;
  }
};

// ===== YAHOO =====
const getYahoo = async (ticker) => {
  const data = await safeGet(`https://query1.finance.yahoo.com/v7/finance/quote?symbols=${ticker}`);
  const s = data?.quoteResponse?.result?.[0];
  if (!s) return null;

  return {
    ticker,
    price: s.regularMarketPrice || 0,
    eps: s.epsTrailingTwelveMonths || 0,
    pe: s.trailingPE || null
  };
};

// ===== FMP =====
const getFMP = async (ticker) => {
  if (!FMP) return {};

  const [inc, ratio] = await Promise.all([
    safeGet(`https://financialmodelingprep.com/api/v3/income-statement/${ticker}?limit=2&apikey=${FMP}`),
    safeGet(`https://financialmodelingprep.com/api/v3/ratios/${ticker}?limit=1&apikey=${FMP}`)
  ]);

  return {
    revenueGrowth: inc?.length >= 2 ? (inc[0].revenue - inc[1].revenue) / inc[1].revenue : 0,
    peg: ratio?.[0]?.priceEarningsToGrowthRatio || null,
    debtEquity: ratio?.[0]?.debtEquityRatio || null
  };
};

// ===== ENTRY =====
const getEntry = async (ticker, price) => {
  const data = await safeGet(`https://financialmodelingprep.com/api/v3/historical-price-full/${ticker}?apikey=${FMP}`);
  const prices = data?.historical?.map(p=>p.close) || [];

  const sma = (arr,n)=> arr.length>=n ? arr.slice(0,n).reduce((a,b)=>a+b,0)/n : null;

  const s20 = sma(prices,20);
  const s50 = sma(prices,50);

  if (!s20 || !s50) return "WAIT";
  if (price > s20 && s20 > s50) return "BREAKOUT";
  if (price > s50 && price < s20) return "PULLBACK";

  return "WAIT";
};

// ===== SCORE =====
const score = (s) => {
  let sc = 0;

  if (s.revenueGrowth > 0.15) sc+=2;
  if (s.eps > 0) sc+=1;
  if (s.pe && s.pe < 25) sc+=1;
  if (s.peg && s.peg < 1.5) sc+=1;
  if (s.debtEquity && s.debtEquity < 1) sc+=1;
  if (s.price > 20) sc+=1;

  sc+=2;

  let signal = "AVOID";
  if (sc >= 8) signal="BUY";
  else if (sc >= 6) signal="HOLD";

  return {...s, score: sc, signal};
};

// ===== ALERT =====
const sendAlert = async (s) => {
  const msg = `🚀 ${s.ticker}\n${s.signal} | ${s.entrySignal}\n$${s.price}`;

  await axios.post(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    chat_id: CHAT_ID,
    text: msg
  });
};

// ===== SCAN =====
const scan = async () => {
  const tickers = ["AAPL","TSLA","NVDA","AMD","PLTR","META"];

  for (let t of tickers) {
    const y = await getYahoo(t);
    if (!y) continue;

    const f = await getFMP(t);
    const entry = await getEntry(t, y.price);

    const s = score({...y, ...f, entrySignal: entry});

    await Stock.create(s);

    if (s.signal==="BUY" && (entry==="BREAKOUT" || entry==="PULLBACK")) {
      await sendAlert(s);
    }
  }
};

// ===== CRON =====
cron.schedule("*/15 * * * *", scan);

// ===== API =====
app.get("/api/signals", async (req,res)=>{
  const data = await Stock.find().sort({date:-1}).limit(50);
  res.json(data);
});

app.get("/api/buy", async (req,res)=>{
  const data = await Stock.find({signal:"BUY"}).sort({date:-1}).limit(20);
  res.json(data);
});

app.listen(process.env.PORT || 3000, ()=>console.log("Server running"));
