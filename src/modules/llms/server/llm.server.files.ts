import { TRPCError } from '@trpc/server';


/**
 * The file routes (Anthropic and Gemini files, OpenAI container files) hand back what the host answers, so the host is the
 * vendor's or the deployment's own (env), never another that the caller names: that would be a download service for any
 * address. Chat and the other AI routes keep custom hosts: they are how people bring their own services.
 */
export function llmsAssertFilesHost(vendor: string, isOwnHost: boolean): void {
  if (!isOwnHost)
    throw new TRPCError({ code: 'BAD_REQUEST', message: `${vendor} files are available at ${vendor}'s own address only, and this service is set to another API host.` });
}
