const mongoose=require("mongoose");
const Schema=mongoose.Schema;
const reviewSchema=new Schema({
    comment:String,
    rating:{
        type:Number,
        min:1,
        max:5
    },
    createdAt:{
        type:Date,
        default:Date.now
    },
    author:{
        type:Schema.Types.ObjectId,
        ref:"User",
    },
    // Set for reviews written after a completed stay. Legacy reviews have neither.
    listing:{
        type:Schema.Types.ObjectId,
        ref:"Listing",
    },
    booking:{
        type:Schema.Types.ObjectId,
        ref:"Booking",
    },
});
// One review per booking, enforced by the database (also under concurrent posts).
reviewSchema.index({ booking: 1 }, { unique: true, partialFilterExpression: { booking: { $type: "objectId" } } });
module.exports=mongoose.model("Review",reviewSchema);
