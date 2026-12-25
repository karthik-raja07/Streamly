import "server-only";
import { MongoClient, type MongoClientOptions } from "mongodb";

const options: MongoClientOptions = {
  maxPoolSize: 10,
  minPoolSize: 0,
  maxIdleTimeMS: 60_000,
  serverSelectionTimeoutMS: 10_000,
  connectTimeoutMS: 10_000,
  socketTimeoutMS: 45_000,
  retryWrites: true,
  retryReads: true,
};

declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined;
}

export function getMongoClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    return Promise.reject(
      new Error("Missing MONGODB_URI environment variable.")
    );
  }

  if (!globalThis._mongoClientPromise) {
    globalThis._mongoClientPromise = new MongoClient(uri, options)
      .connect()
      .catch((err: unknown) => {
        globalThis._mongoClientPromise = undefined;
        const message =
          err instanceof Error ? err.message : "Unknown MongoDB connection error";
        console.error("[MongoDB] Connection failed:", message);
        throw err;
      });
  }

  return globalThis._mongoClientPromise;
}

// Lazy PromiseLike wrapper so `await clientPromise` never caches a rejected
// connection across requests and never connects eagerly at module import time.
const clientPromise: PromiseLike<MongoClient> = {
  then<TResult1 = MongoClient, TResult2 = never>(
    onfulfilled?: ((value: MongoClient) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return getMongoClient().then(onfulfilled, onrejected);
  },
};

export default clientPromise;
