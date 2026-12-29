import { parentPort, workerData } from "node:worker_threads";
import { readOwner } from "./readOwner";

parentPort?.postMessage(readOwner(workerData));
