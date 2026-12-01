import { z } from 'zod';

/** The conversation so far: the last 20 turns, 4,000 characters each (docs 03 §3.1). */
export const ChatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(4000) }))
    .min(1, 'Ask a question')
    .max(20, 'Start a new conversation – at most 20 turns')
    .refine((m) => m[m.length - 1]?.role === 'user', 'The last message must be your question'),
});
export type ChatDto = z.infer<typeof ChatSchema>;
