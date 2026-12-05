/**
 * Is this NexEd running as a remotely hosted service rather than on the
 * learner's own machine? Set NEXED_HOSTED=1, or deploy to Vercel (which sets
 * VERCEL=1). Hosted mode turns off ChatGPT plan sign-in (OpenAI's terms) and
 * requires an access password, so strangers can't spend the owner's AI credits.
 */
export const isHosted = () => process.env.NEXED_HOSTED === "1" || process.env.VERCEL === "1";
