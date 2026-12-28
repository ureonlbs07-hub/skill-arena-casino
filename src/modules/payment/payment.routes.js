const express = require('express')
const router = express.Router()
const paymentService = require('./payment.service')

router.get('/status/:transactionId', async (req, res, next) => {
  try { res.json(await paymentService.getTransactionStatus(req.params.transactionId)) } catch (error) { next(error) }
})

module.exports = router
