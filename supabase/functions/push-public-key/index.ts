Deno.serve(async (request: Request) => {
  const headers = { "Cache-Control": "no-store", "Content-Type": "application/json" };
  if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405, headers });
  try {
    const publicKey = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
    const privateKey = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
    const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
    const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)) throw Error("invalid configuration");
    const raw = decode(publicKey);
    if (raw.length !== 65 || raw[0] !== 4 || decode(privateKey).length !== 32) throw Error("invalid configuration");
    const signing = await crypto.subtle.importKey("jwk", { kty:"EC", crv:"P-256", x:encode(raw.slice(1,33)), y:encode(raw.slice(33)), d:privateKey, ext:false, key_ops:["sign"] }, {name:"ECDSA",namedCurve:"P-256"}, false,["sign"]);
    const verify = await crypto.subtle.importKey("raw",raw,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const challenge = new TextEncoder().encode("scholario-vapid-key-check");
    const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},signing,challenge);
    if (!(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},verify,signature,challenge))) throw Error("key mismatch");
    return Response.json({publicKey, signingKeyVerified:true}, {headers});
  } catch { return Response.json({error:"Push key configuration is unavailable"},{status:503,headers}); }
});
