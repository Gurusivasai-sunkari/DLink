export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'DLink SRM AP API',
    version: '1.0.0',
    description:
      'Production backend API for DLink (SRM AP campus community platform). Student auth uses Google OAuth (@srmapu.edu.in); Admin auth uses Registration Number + Password.',
  },
  servers: [{ url: 'http://localhost:4000', description: 'Local Development' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/api/health': {
      get: {
        summary: 'Health and database readiness check',
        security: [],
        responses: { '200': { description: 'Service status' } },
      },
    },
    '/api/auth/google': {
      post: {
        summary: 'Student Google Sign-In (@srmapu.edu.in only)',
        security: [],
        responses: { '200': { description: 'JWT + user' }, '403': { description: 'Domain/verification rejected' } },
      },
    },
    '/api/auth/admin/login': {
      post: {
        summary: 'Admin login via Registration Number + Password',
        security: [],
        responses: { '200': { description: 'JWT + mustChangePassword flag' } },
      },
    },
    '/api/auth/admin/change-password': {
      post: { summary: 'Change initial or existing admin password', responses: { '200': { description: 'Updated' } } },
    },
    '/api/auth/me': {
      get: { summary: 'Current authenticated user profile', responses: { '200': { description: 'User profile' } } },
    },
    '/api/users/me': {
      patch: { summary: 'Update own profile preferences', responses: { '200': { description: 'Updated profile' } } },
    },
    '/api/users/notifications': {
      get: { summary: 'List user notifications', responses: { '200': { description: 'Notifications list' } } },
    },
    '/api/users/appeals': {
      post: { summary: 'Submit suspension/strike appeal', responses: { '201': { description: 'Appeal submitted' } } },
    },
    '/api/posts': {
      get: { summary: 'List published posts with filter & pagination', responses: { '200': { description: 'Posts' } } },
      post: { summary: 'Create post (auto-moderated)', responses: { '201': { description: 'Created post' } } },
    },
    '/api/posts/bookmarks/me': {
      get: { summary: 'List bookmarked posts', responses: { '200': { description: 'Bookmarked posts' } } },
    },
    '/api/posts/{id}': {
      patch: { summary: 'Edit own post', responses: { '200': { description: 'Updated post' } } },
      delete: { summary: 'Soft-delete own post', responses: { '200': { description: 'Deleted' } } },
    },
    '/api/posts/{id}/comments': {
      post: { summary: 'Add comment or reply (auto-moderated)', responses: { '201': { description: 'Comment created' } } },
    },
    '/api/posts/{id}/react': {
      post: { summary: 'Toggle/set post reaction', responses: { '200': { description: 'Reaction state' } } },
    },
    '/api/posts/{id}/bookmark': {
      post: { summary: 'Toggle post bookmark', responses: { '200': { description: 'Bookmark state' } } },
    },
    '/api/posts/{id}/report': {
      post: { summary: 'Report a post (duplicate-prevented)', responses: { '201': { description: 'Report logged' } } },
    },
    '/api/communities': {
      get: { summary: 'List communities', responses: { '200': { description: 'Communities' } } },
      post: { summary: 'Create community (Moderator+)', responses: { '201': { description: 'Created' } } },
    },
    '/api/communities/{id}': {
      get: { summary: 'Community detail, rules, and members', responses: { '200': { description: 'Community detail' } } },
    },
    '/api/communities/{id}/join': {
      post: { summary: 'Join or leave community', responses: { '200': { description: 'Membership state' } } },
    },
    '/api/communities/{id}/messages': {
      get: { summary: 'Community chat message history', responses: { '200': { description: 'Messages' } } },
      post: { summary: 'Send community chat message (Socket.IO + moderated)', responses: { '201': { description: 'Sent' } } },
    },
    '/api/study/doubts': {
      get: { summary: 'List Study Hub doubts', responses: { '200': { description: 'Doubts' } } },
      post: { summary: 'Ask a study doubt', responses: { '201': { description: 'Created' } } },
    },
    '/api/study/doubts/{id}/answers': {
      post: { summary: 'Answer a study doubt', responses: { '201': { description: 'Created' } } },
    },
    '/api/study/doubts/{doubtId}/answers/{answerId}/accept': {
      post: { summary: 'Mark an answer as useful', responses: { '200': { description: 'Accepted' } } },
    },
    '/api/study/notes': {
      get: { summary: 'List study notes', responses: { '200': { description: 'Notes' } } },
      post: { summary: 'Upload study note metadata', responses: { '201': { description: 'Created' } } },
    },
    '/api/events': {
      get: { summary: 'List campus events', responses: { '200': { description: 'Events' } } },
      post: { summary: 'Create campus event (Admin+)', responses: { '201': { description: 'Created' } } },
    },
    '/api/events/{id}/interest': {
      post: { summary: 'Toggle event RSVP interest', responses: { '200': { description: 'Interest state' } } },
    },
    '/api/events/{id}/reminder': {
      post: { summary: 'Toggle event reminder', responses: { '200': { description: 'Reminder state' } } },
    },
    '/api/admin/overview': {
      get: { summary: 'Admin dashboard metrics (Staff+)', responses: { '200': { description: 'Overview' } } },
    },
    '/api/admin/students/{id}/role': {
      patch: { summary: 'Promote/demote student role (Super Admin ONLY)', responses: { '200': { description: 'Updated' } } },
    },
    '/api/admin/moderation/queue': {
      get: { summary: 'Flagged content queue with moderation evidence', responses: { '200': { description: 'Queue' } } },
    },
    '/api/admin/dictionary': {
      get: { summary: 'List restricted keywords', responses: { '200': { description: 'Dictionary' } } },
      post: { summary: 'Add keyword', responses: { '201': { description: 'Added' } } },
    },
  },
};
