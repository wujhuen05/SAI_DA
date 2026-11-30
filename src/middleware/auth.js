const { getSetupStatus } = require('../config');

function requireAuthSetup(_request, response, next) {
  const { databaseConfigured, sessionConfigured } = getSetupStatus();
  if (!databaseConfigured) {
    return response.status(503).json({
      error: 'DATABASE_URL_REQUIRED',
      message: 'Neon PostgreSQL DATABASE_URL 설정이 필요합니다.'
    });
  }
  if (!sessionConfigured) {
    return response.status(503).json({
      error: 'SESSION_SECRET_REQUIRED',
      message: '32자 이상의 SESSION_SECRET 설정이 필요합니다.'
    });
  }
  next();
}

function requireAuth(request, response, next) {
  if (!request.session?.userId) {
    return response.status(401).json({ error: 'AUTHENTICATION_REQUIRED', message: '로그인이 필요합니다.' });
  }
  next();
}

function projectIdParam(request, response, next) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.params.projectId)) {
    return response.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '프로젝트를 찾을 수 없습니다.' });
  }
  next();
}

function letterIdParam(request, response, next) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.params.letterId)) {
    return response.status(404).json({ error: 'LETTER_NOT_FOUND', message: '편지를 찾을 수 없습니다.' });
  }
  next();
}

function handleDatabaseError(error, response) {
  if (error.code === 'PROJECT_NOT_FOUND') {
    return response.status(404).json({ error: error.code, message: '프로젝트를 찾을 수 없습니다.' });
  }
  if (error.code === 'OBJECT_STORAGE_REQUIRED') {
    return response.status(503).json({ error: error.code, message: 'Supabase Storage 설정이 필요합니다. 서버 환경변수를 확인해 주세요.' });
  }
  if (error.code === 'OBJECT_STORAGE_FAILED') {
    return response.status(503).json({ error: error.code, message: 'Supabase Storage 요청에 실패했습니다. 버킷 설정과 저장소 한도를 확인해 주세요.' });
  }
  if (error.code === 'DATABASE_URL_REQUIRED') {
    return response.status(503).json({ error: error.code, message: 'Neon PostgreSQL 설정이 필요합니다.' });
  }
  if (error.code === '42P01' || error.code === '42703') {
    return response.status(503).json({
      error: 'DATABASE_NOT_MIGRATED',
      message: 'DB 마이그레이션이 필요합니다. npm run db:migrate를 실행해 주세요.'
    });
  }
  if (error.code === '23505') {
    return response.status(409).json({ error: 'CONFLICT', message: '이미 사용 중인 값입니다.' });
  }
  if (error.code === '23503' || error.code === '23514') {
    return response.status(400).json({ error: 'INVALID_REFERENCE', message: '요청한 관계 또는 값이 올바르지 않습니다.' });
  }
  if (error.code?.startsWith('08') || ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', '57P01', '28P01'].includes(error.code)) {
    return response.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'Neon 데이터베이스에 연결할 수 없습니다.' });
  }
  console.error('Request failed.');
  return response.status(500).json({ error: 'INTERNAL_ERROR', message: '요청을 처리하지 못했습니다.' });
}

module.exports = { requireAuthSetup, requireAuth, projectIdParam, letterIdParam, handleDatabaseError };
