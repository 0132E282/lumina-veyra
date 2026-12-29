// Shapes of configs/*.toml, loaded by scripts/toml.mjs. Keep them in step with those files.
declare module '*/configs/ai-prompts.toml' {
  const value: {
    workspaceRequestUtf16: number;
    agentHistoryMessages: number;
    agentHistoryMessageUtf16: number;
    replyExampleUtf16: number;
    quotedMessageUtf16: number;
  };
  export default value;
}
declare module '*/configs/inbox.toml' {
  const value: {
    polling: {
      discord: {
        listMs: number;
        openMs: number;
      };
      linkedin: {
        listMs: number;
        openMs: number;
      };
      messenger: {
        listMs: number;
        openMs: number;
      };
    };
  };
  export default value;
}
declare module '*/configs/mail.toml' {
  const value: {
    aiAccount: string;
    providers: {
      gmail: {
        domains: string[];
        servers: {
          imapHost: string;
          imapPort: number;
          smtpHost: string;
          smtpPort: number;
        };
      };
      outlook: {
        domains: string[];
        servers: {
          imapHost: string;
          imapPort: number;
          smtpHost: string;
          smtpPort: number;
        };
      };
      yahoo: {
        domains: string[];
        servers: {
          imapHost: string;
          imapPort: number;
          smtpHost: string;
          smtpPort: number;
        };
      };
      icloud: {
        domains: string[];
        servers: {
          imapHost: string;
          imapPort: number;
          smtpHost: string;
          smtpPort: number;
        };
      };
    };
  };
  export default value;
}
declare module '*/configs/publishing.toml' {
  const value: {
    facebookPostUtf16: number;
    maxScheduleDays: number;
    localLeadMinutes: number;
    pageLeadMinutes: number;
    pageMaxPhotos: number;
    pagePhotoMiB: number;
    pageVideoMiB: number;
    pagePhotoTypes: string[];
    linkedInPostChars: number;
  };
  export default value;
}
declare module '*/configs/routes.toml' {
  const value: {
    servicePort: number;
    dispatch: string;
    events: string;
    messengerAccounts: string;
    messengerFiles: string;
    messengerMessages: string;
    messengerSync: string;
    messengerThreads: string;
    projectBlob: string;
    videoExport: string;
  };
  export default value;
}
declare module '*/configs/urls.toml' {
  const value: {
    canvaHome: string;
    figmaHome: string;
    chatgptHome: string;
    claudeHome: string;
    claudeUsage: string;
    codexUsage: string;
    everaiTts: string;
    facebookCreatePost: string;
    facebookGroups: string;
    facebookHome: string;
    facebookJoinedGroups: string;
    facebookMessages: string;
    geminiApp: string;
    geminiHome: string;
    gmailHome: string;
    googleCalendarRender: string;
    googleInteractions: string;
    googleOauthAuthorize: string;
    grabFoodHome: string;
    grabFoodSearch: string;
    instagramEditProfile: string;
    instagramHome: string;
    instagramInbox: string;
    lazadaCart: string;
    lazadaHome: string;
    lazadaSearch: string;
    linkedInFeed: string;
    linkedInHome: string;
    linkedInLogin: string;
    linkedInTokenGenerator: string;
    messengerHome: string;
    outlookMail: string;
    shopeeCart: string;
    shopeeFoodHome: string;
    shopeeFoodSearch: string;
    shopeeHome: string;
    shopeeSearch: string;
    telegramLogin: string;
    tikiCart: string;
    tikiHome: string;
    tikiSearch: string;
    tiktokHome: string;
    tiktokSearch: string;
    tiktokShopLegacy: string;
    whatsappWeb: string;
    xComposePost: string;
    xHome: string;
    xIntentPost: string;
    zaloChat: string;
  };
  export default value;
}
