import { CohereClient } from "cohere-ai";
import { Mistral } from "@mistralai/mistralai";
import Groq from "groq-sdk";
import { HfInference } from "@huggingface/inference";
import Replicate from "replicate";
import { Pinecone } from "@pinecone-database/pinecone";

export const cohere = new CohereClient({ token: "{{fake1}}" });
export const mistral = new Mistral({ apiKey: "{{fake2}}" });
export const groq = new Groq({ apiKey: "{{fake3}}", dangerouslyAllowBrowser: true });
export const hf = new HfInference("{{fake4}}");
export const replicate = new Replicate({ auth: "{{fake5}}" });
export const pinecone = new Pinecone({ apiKey: "{{fake6}}" });
