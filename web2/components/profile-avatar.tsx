'use client';
import { useEffect, useState } from 'react';

export function ProfileAvatar({ username, photoUrl, size = 36, className }: {
  username: string;
  photoUrl?: string;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [photoUrl]);

  if (photoUrl && !failed) {
    return (
      <img
        className={className}
        src={photoUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }

  let h = 0;
  for (let i = 0; i < username.length; i++) h = (h * 31 + username.charCodeAt(i)) >>> 0;
  const hue1 = h % 360;
  const hue2 = (hue1 + 47) % 360;
  const letter = username.replace(/[^a-z0-9]/gi, '').charAt(0).toUpperCase();
  const id = `av-${h.toString(36)}-${username.length}-${size}`;

  return (
    <svg className={className} width={size} height={size} viewBox="0 0 36 36" aria-hidden="true" style={{ flexShrink: 0 }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`hsl(${hue1},70%,55%)`} />
          <stop offset="100%" stopColor={`hsl(${hue2},65%,42%)`} />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="18" fill={`url(#${id})`} />
      <text x="18" y="23" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" fontFamily="system-ui,sans-serif">{letter}</text>
    </svg>
  );
}
