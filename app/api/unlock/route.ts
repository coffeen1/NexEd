import { ACCESS_COOKIE, ACCESS_COOKIE_MAX_AGE, accessToken, safeEqual, safeNext } from "@/src/platform/access-gate";

/** Check the access password from the unlock form and set the access cookie. */
export async function POST(req: Request) {
  const form = await req.formData();
  const password = String(form.get("password") ?? "");
  const next = safeNext(String(form.get("next") ?? "/"));
  const expected = process.env.NEXED_ACCESS_PASSWORD;
  const back = (path: string) => new Response(null, { status: 303, headers: { location: path } });

  if (!expected || !(await safeEqual(password, expected))) {
    // Slow down guessing.
    await new Promise((r) => setTimeout(r, 800));
    return back(`/unlock?error=1&next=${encodeURIComponent(next)}`);
  }

  const res = back(next);
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  res.headers.append(
    "set-cookie",
    `${ACCESS_COOKIE}=${await accessToken(expected)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ACCESS_COOKIE_MAX_AGE}${secure}`,
  );
  return res;
}
