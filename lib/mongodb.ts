import { MongoClient, type MongoClientOptions } from "mongodb";

const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error(
    "Please add MONGODB_URI to your environment variables."
  );
}

const options: MongoClientOptions = {
  maxPoolSize: 10,
  minPoolSize: 1,
  serverSelectionTimeoutMS: 10_000,
  connectTimeoutMS: 10_000,
};

declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined;
}

function getClientPromise(): Promise<MongoClient> {
  if (!globalThis._mongoClientPromise) {
    globalThis._mongoClientPromise = new MongoClient(uri!, options)
      .connect()
      .catch((err) => {
        globalThis._mongoClientPromise = undefined;
        throw err;
      });
  }
  return globalThis._mongoClientPromise;
}

const clientPromise: Promise<MongoClient> = getClientPromise();

export default clientPromise;
