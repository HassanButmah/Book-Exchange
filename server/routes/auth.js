const express = require('express');
const router = express.Router();
const { register, verify, login, resend, requestReset, reset } = require('../controllers/authController');

router.post('/register', register);
router.post('/verify',   verify);
router.post('/login',    login);
router.post('/resend',   resend);

router.post('/request-reset',requestReset);
router.post('/reset',reset);
module.exports = router;
