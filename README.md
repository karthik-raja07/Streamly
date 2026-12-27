# Streamly – Full-Stack Video Sharing Platform

A modern, full-stack video-sharing platform built with **Next.js, React, TypeScript, and MongoDB**. Streamly brings video streaming, content creation, user interactions, subscriptions, secure authentication, and real-time video communication together in one responsive web application.

## About the Project

Streamly is designed to provide an integrated video-sharing experience where users can discover and watch videos, upload content, interact with creators, manage subscriptions, and communicate through real-time video calls. The application uses a modular architecture with cloud-based media storage, secure authentication, database-driven APIs, and responsive user interfaces.

## Key Features

### 1. Video Sharing and Streaming
- Dynamic homepage with video browsing and categories.
- Video search and dedicated video watch pages.
- Custom video player and watch progress management.
- Like, share, and Watch Later functionality.
- Watch history and channel pages.

### 2. Authentication and Account Security
- Google Sign-In and email-based authentication.
- Firebase Authentication and server-side token verification.
- User account synchronization with MongoDB.
- OTP-based email verification.
- Session management and login activity tracking.

### 3. Creator Studio and Video Upload
- Video uploading and content management.
- Cloudinary integration for video and image storage.
- MongoDB-based video metadata management.
- Creator-focused content management features.

### 4. Comments and User Interactions
- Commenting and engagement functionality.
- Video likes and user interactions.
- Multilingual comment translation.
- Translation fallback mechanisms for improved reliability.

### 5. Subscriptions, Downloads and Payments
- Subscription plans and membership management.
- Video download functionality with quota management.
- Razorpay payment integration in test mode.
- Invoice generation and email notifications.
- Subscription and transaction record management.

### 6. Real-Time Video Calling
- One-to-one and group video meetings.
- Meeting creation using room IDs and joining links.
- WebRTC-based audio and video communication.
- Camera and microphone controls.
- Screen sharing and participant communication.
- MongoDB-backed signaling APIs.

## Technology Stack

| Category | Technologies |
|---|---|
| Frontend | Next.js 15, React 19 |
| Programming Language | TypeScript |
| Styling | Tailwind CSS 4 |
| Backend | Next.js API Route Handlers |
| Database | MongoDB Atlas |
| Authentication | Firebase Authentication, Firebase Admin SDK |
| Media Storage | Cloudinary |
| Payment Gateway | Razorpay |
| Email Service | Brevo |
| Real-Time Communication | WebRTC |
| Version Control | Git, GitHub |
| Deployment | Vercel |

## System Architecture

Streamly follows a client-server architecture.

- **Frontend:** Next.js and React provide the responsive user interface and handle user interactions.
- **Backend:** Next.js API Route Handlers process authentication, video operations, comments, subscriptions, payments, and meeting-related requests.
- **Database:** MongoDB Atlas stores application data, including users, videos, comments, subscriptions, sessions, and meeting information.
- **Cloud Storage:** Cloudinary stores and delivers video and image assets.
- **Authentication:** Firebase manages user authentication, while Firebase Admin SDK verifies authentication tokens on the server.
- **Real-Time Communication:** WebRTC handles audio/video communication, supported by MongoDB-backed signaling APIs.

## Getting Started

### Prerequisites
- Node.js
- npm
- Git
- MongoDB Atlas account
- Firebase project
- Cloudinary account

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/karthik-raja07/Streamly.git
   ```

2. Navigate to the project directory:

   ```bash
   cd Streamly
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Configure the required environment variables in a `.env.local` file using the project's environment configuration.

5. Start the development server:

   ```bash
   npm run dev
   ```

6. Open your browser and visit:

   ```text
   http://localhost:3000
   ```

## Production Deployment

Streamly is deployed using **Vercel**, with GitHub integration for source control and deployment updates. Pushing changes to the connected deployment branch triggers an automatic deployment.

**Live Application:** https://streamly-sooty.vercel.app/

## Project Objectives

- Build a complete full-stack web application.
- Understand frontend and backend integration.
- Implement secure authentication and session management.
- Work with cloud databases and media storage.
- Integrate third-party payment and email services.
- Develop real-time communication using WebRTC.
- Gain practical experience in testing and cloud deployment.

## Future Enhancements

- Advanced video recommendation system.
- Improved content moderation.
- Enhanced analytics for creators.
- Optimized video delivery and streaming performance.
- Additional security and scalability improvements.

## Author

**Karthik Raja R.**

B.E. Computer Science and Engineering

[GitHub – karthik-raja07](https://github.com/karthik-raja07)

---

*Streamly – Watch. Create. Connect.*
