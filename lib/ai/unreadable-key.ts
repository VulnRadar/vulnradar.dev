import { APP_NAME } from "@/lib/config/client-constants";

/**
 * What a user is told when their saved AI key no longer decrypts. Their AI
 * calls are refused rather than answered by the instance's AI, which would
 * send their scan to a provider they did not choose. Kept free of server
 * imports so the profile tab and the verify modal can show the same words.
 */
export const UNREADABLE_AI_KEY_MESSAGE = `Your saved AI key could not be read. Save it again in Profile > AI, or switch to ${APP_NAME} AI.`;
