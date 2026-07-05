const request = require('supertest');
const express = require('express');
const authRoutes = require('../src/routes/auth');
const { getDb } = require('../src/db');
const uuid = require('uuid');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);

describe('Auth Routes', () => {
  let testEmail;
  let testPassword = 'password123';

  beforeAll(() => {
    testEmail = `test-${uuid.v4()}@example.com`;
  });

  it('should register a new user successfully', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Test User',
        email: testEmail,
        password: testPassword
      });
    
    expect(res.statusCode).toEqual(201);
    expect(res.body).toHaveProperty('token');
    expect(res.body.user).toHaveProperty('email', testEmail);
  });

  it('should fail to register with an existing email', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Test User 2',
        email: testEmail,
        password: testPassword
      });
    
    expect(res.statusCode).toEqual(409);
    expect(res.body).toHaveProperty('error', 'User already exists');
  });

  it('should login an existing user successfully', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: testEmail,
        password: testPassword
      });
    
    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('token');
  });

  it('should fail to login with wrong password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: testEmail,
        password: 'wrongpassword'
      });
    
    expect(res.statusCode).toEqual(401);
  });
});
