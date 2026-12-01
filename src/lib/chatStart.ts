import Constants from 'expo-constants';
import { authHeaders, handleResponse, transformChatSession, type ChatSession } from './api';

// Same base URL expression as src/lib/api.ts (its API_URL is not exported, and api.ts
// is kept untouched by the UI port so it stays byte-identical to main).
const API_URL =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ||
  'https://sales-website-backend-624770114041.asia-south1.run.app/api';

// Start (or reopen) a 1:1 chat from the New chat picker. The backend route is
// chatController.qualifyAndConnect and it reads `answers`; an empty object means
// "no qualification questions", i.e. just connect. The old `qualify` helper sent
// `qualificationData`, which the route never read, and was removed from api.ts.
export async function startChat(partnerId: string, myId?: string): Promise<ChatSession> {
  const r = await fetch(`${API_URL}/chat/qualify`, {
    method: 'POST',
    headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ partnerId, answers: {} }),
  });
  const data = await handleResponse<{ session: any }>(r);
  return transformChatSession(data.session, myId);
}
