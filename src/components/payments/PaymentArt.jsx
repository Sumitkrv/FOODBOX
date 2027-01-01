// Original FOODBOX drawings for the states of a payment. They are vectors, so they stay sharp at any size.
// Each one only decorates text that says the same thing.

const badges = {
  success: { fill: "#059669", mark: <path d="m-11 1 8 8 15-17" /> },
  pending: { fill: "#D97706", mark: <path d="M0-12V1l9 6" /> },
  failed: { fill: "#DC2626", mark: <path d="m-9-9 18 18M9-9-9 9" /> },
  refund: { fill: "#0284C7", mark: <path d="M-6-11-12-4l6 7M-11-4H3a9 9 0 0 1 0 18H-4" /> },
};

function Leaf({ x, y, turn, tone }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <path d="M0 0C-14-10-16-30 0-46 16-30 14-10 0 0Z" fill={tone} />
      <path d="M0-4v-32" stroke="#ECFDF5" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.7" />
    </g>
  );
}

function Produce() {
  return (
    <g>
      <Leaf x={96} y={84} turn={-28} tone="#16A34A" />
      <Leaf x={110} y={80} turn={-4} tone="#22C55E" />
      <Leaf x={124} y={84} turn={22} tone="#15803D" />
      <path d="M142 90 165 38c6-3 13 2 12 9l-22 50Z" fill="#F97316" />
      <path d="m152 68 8 3m-2-17 8 3" stroke="#C2410C" strokeWidth="2" strokeLinecap="round" />
      <path d="M170 40c-2-12 4-19 9-21 1 8 0 16-5 21m1 1c8-9 16-9 20-6-4 7-11 11-19 9" fill="#22C55E" />
      <circle cx="82" cy="78" r="17" fill="#EF4444" />
      <path d="m82 61-8 2 6 3-3 7 6-5 6 5-2-7 6-3Z" fill="#15803D" />
      <ellipse cx="76" cy="73" rx="4" ry="6" fill="#FCA5A5" opacity="0.8" transform="rotate(35 76 73)" />
    </g>
  );
}

function Box() {
  return (
    <g>
      <path d="m62 86-22-13 28-12 24 13Zm116 0 22-13-28-12-24 13Z" fill="#E7B77C" />
      <path d="M62 86h116l-7 66a8 8 0 0 1-8 7H77a8 8 0 0 1-8-7Z" fill="#D99A5B" />
      <path d="M62 86h116l-1.5 14h-113Z" fill="#C4854A" />
      <path d="M65.5 112h109l-2.4 22H67.9Z" fill="#FF6B35" />
      <text x="120" y="128" textAnchor="middle" fontSize="13" fontWeight="800" letterSpacing="2" fill="#fff" fontFamily="system-ui, sans-serif">FOODBOX</text>
    </g>
  );
}

export default function PaymentArt({ variant = "pending", className = "mx-auto h-36 w-auto sm:h-44" }) {
  const badge = badges[variant];
  return (
    <svg viewBox="0 0 240 180" className={className} aria-hidden="true" focusable="false" data-art={variant}>
      <ellipse cx="120" cy="94" rx="110" ry="80" fill="#FF6B35" opacity="0.1" />
      <ellipse cx="120" cy="162" rx="78" ry="7" fill="#7C2D12" opacity="0.14" />
      {variant !== "empty" && <Produce />}
      <Box />
      {badge && (
        <g transform="translate(184 136)">
          <circle r="27" fill="#fff" />
          <circle r="22" fill={badge.fill} />
          <g fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">{badge.mark}</g>
        </g>
      )}
      {variant === "success" && (
        <g stroke="#FF6B35" strokeWidth="3" strokeLinecap="round">
          <path d="M34 42v12m-6-6h12M208 40v10m-5-5h10M54 22l4 8M196 98h10" />
        </g>
      )}
      {variant === "empty" && <path d="M98 62c6-10 14-4 12-12m10 16c8-12 18-4 14-18m8 30c6-8 12-4 12-12" fill="none" stroke="#9CA3AF" strokeWidth="2.5" strokeDasharray="4 6" strokeLinecap="round" />}
    </svg>
  );
}
