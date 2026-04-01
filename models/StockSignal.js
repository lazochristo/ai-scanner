const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  ticker: String,
  price: Number,
  score: Number,
  signal: String,
  entrySignal: String,
  date: { type: Date, default: Date.now }
});

module.exports = mongoose.model("StockSignal", schema);
