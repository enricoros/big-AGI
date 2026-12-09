# Contributions policy

What `@claude policy check` applies to an issue or pull request from outside the project, and the shape of its reply.
The check runs when the owner asks for it; issue triage runs on its own (`.github/workflows/claude-issue-triage.yml`).

## Reply

Brief: the author reads it, and its agent works through every line. First line, one of:

- `ACCEPT` - meets every rule below
- `FIX FIRST` - acceptable once the listed items change
- `DECLINE` - a rule below excludes it
- `CLOSED` - a campaign, closed by the check

Then at most three bullets, one line each: the rule that decided, and each change to make. For `CLOSED`, one line:
the repository count and the policy link. Nothing else: no evidence, no file excerpts, no list of what was not run, no
notes on earlier checks, no defense, no summary of the diff.

## Rules

### Campaigns

The definition and the reply text are in the triage prompt (`claude-issue-triage.yml`, step 0). For a pull request,
count the author's pull requests with `gh search prs --author <login>`. One that adds or promotes a product (a provider,
a preset, a docs mention) counts toward a campaign even when its code is written for this repository: an agent writes
that at no cost. One that fixes a defect here is judged as a fix, under Paid and affiliated work.

A campaign is the only case the check closes on its own, and it adds the `campaign` label, which groups campaigns
across issues and pull requests. Every other verdict waits for the owner.

### Providers

A pull request that adds a provider, as a host preset or a dynamic backend:

- `DECLINE` a new registered vendor for an OpenAI-compatible API; rule and reasons in [LLM-vendor-integration.md](../modules/LLM-vendor-integration.md)
- `ACCEPT` needs proof, all of it in the pull request:
  - the dynamic backend path of that guide
  - a description that matches the provider's own pages: no privacy, hosting or performance claim those pages do not make
  - a model list, a chat completion and a streamed reply, run through big-AGI against the provider
- Any OpenAI-compatible host already works without a preset (Models > OpenAI, custom host): a preset adds discovery only

### Paid and affiliated work

- `DECLINE` a pull request the author is paid for on merge (bounties, pay-per-merge programs)
- An author who works for, or is paid by, the product a change touches says so in the pull request; undisclosed is `DECLINE`
- Disclosed and a real fix: judged as any fix. Promotional text for the product comes out first (`FIX FIRST`); naming it as one option among alternatives is fine

### Code

- The rules of `CLAUDE.md`, and the KB document of the area touched
- `main` takes the open-source app; hosted features are out of scope
- The check cannot run code from an outside pull request, and never repeats the author's test results as verified

## Limits

The check never merges and never approves.
