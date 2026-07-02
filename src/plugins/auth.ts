import fp from "fastify-plugin";
import jwt from "@fastify/jwt";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";

export interface TokenPayload {
  sub: string; // player id
  handle: string;
  guest: boolean;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: TokenPayload;
    user: TokenPayload;
  }
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

/** Registers JWT signing/verification and an `authenticate` guard. */
export default fp(async (app) => {
  await app.register(jwt, {
    secret: config.jwtSecret,
    sign: { expiresIn: "30d" },
  });

  app.decorate(
    "authenticate",
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        await req.jwtVerify();
      } catch {
        return reply
          .code(401)
          .send({ error: "unauthorized", message: "Valid token required." });
      }
    }
  );
});
