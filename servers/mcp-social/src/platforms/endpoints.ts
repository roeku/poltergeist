/** The Graph API version this code was written against (current in Meta's changelog when written). */
export const META_GRAPH_VERSION = 'v27.0';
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
  /** Facebook Login dialog, Graph API and the upload host for Reels (Graph API version in META_GRAPH_VERSION). */
  metaAuthorize: string;
  metaGraph: string;
  metaUpload: string;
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
  metaAuthorize: `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`,
  metaGraph: `https://graph.facebook.com/${META_GRAPH_VERSION}`,
  metaUpload: 'https://rupload.facebook.com',
};
