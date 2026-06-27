const mongoose = require("mongoose");
const Schema = mongoose.Schema;
const Review=require("./review.js");

const listingSchema = new Schema({
  title: {
    type: String,
    required: true,
  },
  description:String,
  
  image: {
    url:String,
    filename:String,
    },
    

  price:Number,
  location:String,
  country:String,
  category: {
    type: String,
    enum: [
      "Trending",
      "Rooms",
      "Iconic City",
      "Mountain",
      "Castles",
      "Amazing Pools",
      "Camping",
      "Farms",
      "Arctic",
      "Domes",
      "Boats",
    ],
    default: "Trending",
  },
  reviews:[
    {
      type:Schema.Types.ObjectId,
      ref:"Review",
    }
  ],
  owner:{
    type:Schema.Types.ObjectId,
    ref:"User",
    required:true

  },
  geometry:{
    type: {
      type: String, 
      enum: ['Point'], 
      required: true
    },
  coordinates:{
    type:[Number],
    required:true
  }
}
});

listingSchema.post("findOneAndDelete",async (listings)=>{
  if(listings){
    await Review.deleteMany({_id:{$in:listings.reviews}});
  }
})
const Listing = mongoose.model("Listing", listingSchema);
module.exports = Listing;
