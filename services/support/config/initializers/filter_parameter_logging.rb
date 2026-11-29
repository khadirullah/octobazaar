# Request fields Rails replaces with [FILTERED] wherever it would log them.
# The request log line never holds the body or headers anyway. This keeps
# them out of error reports and debug lines too.
Rails.application.config.filter_parameters += [
  :passw, :email, :secret, :token, :_key, :crypt, :salt, :certificate, :otp, :ssn, :cvv, :cvc,
  :authorization, :x_internal_token
]
