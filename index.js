import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import ejs from 'ejs';
import { drizzle } from "drizzle-orm/libsql";
import { todosTable } from "./src/schema.js";
import { eq } from 'drizzle-orm';
import { createNodeWebSocket } from '@hono/node-ws'
import { WSContext } from 'hono/ws'

/** 
 * @type {Set<WSContext<WebSocket>>} 
 */
let webSockets = new Set();
const db = drizzle({
  connection: "file:db.sqlite",
  logger: true,
});
const app = new Hono();
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

async function sendTodosToAllWS() {
  try {
    const todos = await db.select().from(todosTable).all();
    const html = await ejs.renderFile('views/_todos.html', {
      todos
    });
    for (const webSocket of webSockets) {
      webSocket.send(JSON.stringify({
        type: 'todos',
        html
      }));
    };
  } catch (e) {
    console.error(e);
  };
};

async function sendTodoDetailToAllWS(todoId) {
  try {
    const todo = await db.select().from(todosTable).where(eq(todosTable.id, todoId)).get();
    if (todo) {
      const html = await ejs.renderFile('views/_detail.html', { todo });
      for (const webSocket of webSockets) {
        webSocket.send(JSON.stringify({
          type: 'todo_detail',
          todoId: todo.id,
          html: html
        }));
      }
    }
  } catch (e) {
    console.error(e);
  };
};

function sendTodoDeletedToAllWS(todoId) {
  for (const webSocket of webSockets) {
    webSocket.send(JSON.stringify({
      type: 'todo_deleted',
      todoId: todoId
    }));
  };
};

app.get('/', async function (c) {
  const todos = await db.select().from(todosTable).all();
  const html = await ejs.renderFile('./views/index.html', { todos });
  return c.html(html);
});

app.get('/ws', upgradeWebSocket(function (c) {
  return {
    onOpen(event, ws) {
      console.log('Spojení navázáno.');
      webSockets.add(ws);
    },
    onMessage(event, ws) {
      console.log('Zpráva:', event.data);
    },
    onClose(event, ws) {
      console.log('Spojení ukončeno.');
      webSockets.delete(ws);
    }
  };
}));

app.get('/todo/:id', async function (c) {
  const todoId = Number(c.req.param('id'));
  const todo = await db.select().from(todosTable).where(eq(todosTable.id, todoId)).get();
  if (!todo) {
    return c.notFound();
  } else {
    const html = await ejs.renderFile('./views/detail.html', { todo });
    return c.html(html);
  };
});

app.post('/add-todo', async function (c) {
  const body = await c.req.formData();
  await db.insert(todosTable).values({
    title: body.get('title'),
    done: false,
  });
  sendTodosToAllWS();
  return c.redirect('/');
});

app.post('/done-todo/:id', async function (c) {
  const todoId = Number(c.req.param('id'));
  const todo = await db.select().from(todosTable).where(eq(todosTable.id, todoId)).get();
  await db.update(todosTable).set({ done: !todo.done }).where(eq(todosTable.id, todoId));
  sendTodosToAllWS();
  sendTodoDetailToAllWS(todoId);
  return c.redirect('/');
});

app.post('/update-todo/:id', async function (c) {
  const todoId = Number(c.req.param('id'));
  const body = await c.req.parseBody();
  const todo = await db.select().from(todosTable).where(eq(todosTable.id, todoId)).get();

  if (todo) {
    if (todo.title !== body.title) {
      await db.update(todosTable).set({ title: body.title }).where(eq(todosTable.id, todoId));
    };
    if (todo.priority !== body.priority) {
      await db.update(todosTable).set({ priority: body.priority }).where(eq(todosTable.id, todoId));
    };
    sendTodosToAllWS();
    sendTodoDetailToAllWS(todoId);
    return c.redirect(c.req.header("Referer"));
  } else {
    return c.notFound();
  };
});

app.post('/delete-todo/:id', async function (c) {
  const todoId = Number(c.req.param('id'));
  const todo = await db.select().from(todosTable).where(eq(todosTable.id, todoId)).get();
  if (!todo) return c.notFound();
  await db.delete(todosTable).where(eq(todosTable.id, todoId));
  sendTodosToAllWS();
  sendTodoDeletedToAllWS(todoId);
  return c.redirect('/');
});

const server = serve({ fetch: app.fetch, port: 8080 }, function (info) {
  console.log(`Server spuštěn na adrese http://localhost:${info.port}`);
});

injectWebSocket(server);