const mongoose = require("mongoose");
const initData = require("./data.js");
const Listing = require("../models/listing.js");

if (process.env.NODE_ENV !== "production") {
  require("dotenv").config();
}

const MONGO_URL = process.env.ATLASDB_URL || "mongodb://127.0.0.1:27017/wanderlust";

main()
  .then(() => {
    console.log("connected to DB");
  })
  .catch((err) => {
    console.log(err);
  });

async function main() {
  await mongoose.connect(MONGO_URL);
}

const initDB = async () => {
    try {
      await Listing.deleteMany({});
      initData.data=initData.data.map((obj)=>({...obj,
        owner:"699c2633d7221c8891e97b42",
      }));
      await Listing.insertMany(initData.data);
      console.log("Data was initialized");
    } catch (err) {
      console.error("Error initializing data:", err);
    }
  };
  
  
initDB();
