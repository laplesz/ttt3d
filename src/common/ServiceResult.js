'use strict';
/**
 * Пакет «Обробка помилок (Global)».
 * Єдиний формат результату операцій бізнес-логіки (див. ЛР №3, рис. 4):
 * замість винятків сервіси повертають ServiceResult.ok(...) або ServiceResult.fail(...).
 */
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

  /**
   * @param {string} code    машинний код помилки (див. ErrorCodes)
   * @param {string} message текст для користувача
   */
  static fail(code, message) {
    return new ServiceResult(false, null, code, message);
  }
}

/** Коди помилок, які сервер надсилає клієнту в повідомленні move:rejected / error. */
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
