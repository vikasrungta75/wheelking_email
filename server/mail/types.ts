export interface Addr { address: string; name: string }

/** One email as read from Microsoft 365 or from an exported CSV, before it is stored. */
export interface InMessage {
	providerId: string;
	internetMessageId: string | null;
	conversationId: string | null;
	folder: string;
	sentAt: Date;
	from: Addr;
	to: Addr[];
	cc: Addr[];
	subject: string;
	bodyText: string;
	bodyHtml?: string;
	attachmentNames: string[];
}
