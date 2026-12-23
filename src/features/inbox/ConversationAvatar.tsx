import { useState } from 'react';

export function ConversationAvatar({ name, image }: { name: string; image?: string }) {
  const [failed, setFailed] = useState<string>();
  return <span className="conversation-avatar" aria-hidden="true">{image && image !== failed ? <img src={image} alt="" onError={() => setFailed(image)} /> : Array.from(name)[0]?.toUpperCase() || '?'}</span>;
}
