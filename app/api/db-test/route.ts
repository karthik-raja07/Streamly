
import { NextResponse } from "next/server";
import clientPromise from "@/lib/mongodb";

export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");
    const collection = db.collection("connection_tests");

    const testDocument = {
      message: "MongoDB read/write test",
      createdAt: new Date(),
    };

    const result = await collection.insertOne(testDocument);
    const foundDocument = await collection.findOne({
      _id: result.insertedId,
    });

    await collection.deleteOne({ _id: result.insertedId });

    return NextResponse.json({
      success: true,
      write: result.acknowledged,
      read: foundDocument !== null,
      cleanup: true,
      message: "MongoDB read and write are working!",
    });
  } catch (error) {
    console.error("MongoDB read/write test failed:", error);

    return NextResponse.json(
      { success: false, message: "Database test failed. Check the server terminal." },
      { status: 500 }
    );
  }
}
