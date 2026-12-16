// Browsers without a verified Android handler stay on the public installation guide.
export function GET() {
  return new Response(null, {
    status: 302,
    headers: { Location: '/download#open', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
