// Demo sample videos have been removed in favor of real Cloudinary-hosted videos in MongoDB.
// Existing metadata backed up in brain scratch directory.
export const videos: Array<{
  id: number | string;
  title: string;
  channel: string;
  thumbnail: string;
  videoUrl: string;
  views: string | number;
  category: string;
  duration: string;
}> = [];
