/** Where emails come from. Production: Microsoft Graph (graph.ts). Tests and the demo: a fake source. */
export interface SourceMessage {
	graphId: string;
	internetMessageId: string | null;
	conversationId: string | null;
	receivedAt: Date;
	sentAt: Date;
	from: string;
	fromName: string;
	to: string[];
	cc: string[];
	subject: string;
	body: string;
	webLink: string | null;
	folder: string;
}

export interface MailSource {
	name: string;
	/** Messages received at or after `since` (and before `until` when given), oldest first. */
	list(mailbox: string, folders: string[], since: Date, until?: Date): Promise<SourceMessage[]>;
	/** Earlier messages of a conversation, oldest first (for thread context). */
	thread(mailbox: string, conversationId: string, before: Date, limit: number): Promise<SourceMessage[]>;
}
