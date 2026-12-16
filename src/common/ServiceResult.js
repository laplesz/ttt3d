'use strict';
// Сервіси не кидають винятки, а повертають ok(...) або fail(code, message).
class ServiceResult {
  constructor(success, value, code, message) {
    this.success = success;
    this.value = value;
    this.code = code;
    this.message = message;
    Object.freeze(this);
  }

  static ok(value = null) {
    return new ServiceResult(true, value, null, null);
  }

  static fail(code, message) {
    return new ServiceResult(false, null, code, message);
  }
}

const ErrorCodes = Object.freeze({
  BAD_REQUEST: 'BAD_REQUEST',
  BAD_COORDS: 'BAD_COORDS',
  CELL_OCCUPIED: 'CELL_OCCUPIED',
  NOT_YOUR_TURN: 'NOT_YOUR_TURN',
  CENTER_FORBIDDEN: 'CENTER_FORBIDDEN',
  MATCH_NOT_ACTIVE: 'MATCH_NOT_ACTIVE',
  NOT_IN_MATCH: 'NOT_IN_MATCH',
  ALREADY_IN_MATCH: 'ALREADY_IN_MATCH',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  OWN_ROOM: 'OWN_ROOM',
  UNKNOWN_MODE: 'UNKNOWN_MODE',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INTERNAL: 'INTERNAL',
});

module.exports = { ServiceResult, ErrorCodes };
