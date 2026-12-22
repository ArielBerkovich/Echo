declare global {
  namespace Express {
    interface Request {
      user?: any;
      appChannelsEnabled?: boolean;
    }
  }
}

export {};
