export interface Endpoints {
  xApi: string;
  xAuthorize: string;
  googleAuthorize: string;
  googleToken: string;
  googleRevoke: string;
  googleApi: string;
  googleUpload: string;
  tiktokAuthorize: string;
  tiktokApi: string;
}

export const DEFAULT_ENDPOINTS: Endpoints = {
  xApi: 'https://api.x.com',
  xAuthorize: 'https://x.com/i/oauth2/authorize',
  googleAuthorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  googleToken: 'https://oauth2.googleapis.com/token',
  googleRevoke: 'https://oauth2.googleapis.com/revoke',
  googleApi: 'https://www.googleapis.com',
  googleUpload: 'https://www.googleapis.com/upload',
  tiktokAuthorize: 'https://www.tiktok.com/v2/auth/authorize/',
  tiktokApi: 'https://open.tiktokapis.com',
};
