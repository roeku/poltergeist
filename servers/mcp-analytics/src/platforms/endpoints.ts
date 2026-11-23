export interface Endpoints {
  xApi: string;
  googleApi: string;
  youtubeAnalytics: string;
}

export const DEFAULT_ENDPOINTS: Endpoints = {
  xApi: 'https://api.x.com',
  googleApi: 'https://www.googleapis.com',
  youtubeAnalytics: 'https://youtubeanalytics.googleapis.com',
};
