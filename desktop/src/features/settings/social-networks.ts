/** Các mạng ở mục “Mạng xã hội”, dùng chung cho Kết nối và tài khoản của trợ lý. */
export const socialNetworks = {
  gmail: { name: 'Google', icon: 'google.svg' },
  workspace: { name: 'Google Workspace', icon: 'google.svg' },
  outlook: { name: 'Outlook', icon: 'outlook.svg' },
  zalo: { name: 'Zalo', icon: 'zalo.png' },
  messenger: { name: 'Facebook cá nhân', icon: 'facebook.svg' },
  page: { name: 'Facebook Page', icon: 'facebook.svg' },
  instagram: { name: 'Instagram', icon: 'instagram.svg' },
  whatsapp: { name: 'WhatsApp', icon: 'whatsapp.svg' },
  discord: { name: 'Discord', icon: 'discord.svg' },
  telegram: { name: 'Telegram', icon: 'telegram.svg' },
  linkedin: { name: 'LinkedIn', icon: 'linkedin.png' },
  tiktok: { name: 'TikTok', icon: 'tiktokshop.png' },
  x: { name: 'X', icon: 'x.svg' },
  canva: { name: 'Canva', icon: 'canva.svg' },
  figma: { name: 'Figma', icon: 'figma.svg' },
};
export type SocialId = keyof typeof socialNetworks;

/** Các sàn mua sắm trợ lý có thể có tài khoản riêng. */
export const shopNetworks = {
  shopee: { name: 'Shopee', icon: 'shopee.svg' },
  shopeefood: { name: 'ShopeeFood', icon: 'shopeefood.png' },
  grab: { name: 'Grab', icon: 'grab.png' },
  tiktokshop: { name: 'TikTok Shop', icon: 'tiktokshop.png' },
  lazada: { name: 'Lazada', icon: 'lazada.png' },
  tiki: { name: 'Tiki', icon: 'tiki.png' },
};
export const assistantNetworks = { ...socialNetworks, ...shopNetworks };
export type AssistantId = keyof typeof assistantNetworks;
